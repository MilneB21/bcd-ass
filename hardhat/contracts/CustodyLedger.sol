// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControlled} from "./AccessControlled.sol";
import {BatchRegistry} from "./BatchRegistry.sol";
import {Roles} from "./Roles.sol";

/**
 * @title CustodyLedger
 * @notice Records every custody change of an ingredient batch:
 *         supplier -> distribution centre -> restaurant.
 *
 *  F1  Batch-to-restaurant trace     getBatchRecipients, getBatchTransfers
 *  F2  Dispatch/receipt reconciliation  confirmReceipt, disputeReceipt, recordCorrection, recordUsage
 *  F3  Signed handover + exceptions  createTransfer (expectedBy deadline), updateShipmentStatus,
 *                                    isOverdue, flagException
 *
 *  Routes: supplier -> distribution centre -> restaurant (proposal section 5.2).
 *  A transporter assigned to a transfer updates its shipment status (proposal section 1.3);
 *  custody itself only changes when the receiver signs the receipt.
 *
 *  Rules enforced on chain (proposal section 5.2.2):
 *   - positive quantities, no dispatch above the holder's confirmed balance
 *   - a receipt must match an open transfer and can only be signed by the receiver
 *   - disputed quantities are excluded from stock until recordCorrection is called
 *   - corrections are appended, never overwrite the original dispatch/receipt figures
 *   - every custody event stores a keccak256 hash linked to the previous event of the
 *     same batch, so an altered off-chain copy of the history can be detected (verifyEvents)
 */
contract CustodyLedger is AccessControlled {
    enum TransferStatus {
        InTransit, // 0 - dispatched, waiting for the receiver
        Received, // 1 - receiver confirmed the full quantity
        Disputed, // 2 - receiver counted less than dispatched; nothing credited yet
        Resolved // 3 - dispute settled by recordCorrection
    }

    enum ExceptionType {
        Delayed, // 0 - only after expectedBy has passed
        Missing, // 1 - only after expectedBy has passed
        Damaged, // 2
        TemperatureBreach, // 3
        Other // 4
    }

    /// @notice Physical progress of a shipment, reported by the assigned transporter. Moves forward only.
    enum ShipmentStage {
        AwaitingPickup, // 0 - set at dispatch
        PickedUp, // 1
        OnTheWay, // 2
        Arrived // 3 - at the receiver, waiting for the receipt to be signed
    }

    enum EventType {
        Dispatched, // 0
        Received, // 1
        Disputed, // 2
        Corrected, // 3
        Used, // 4
        ExceptionFlagged, // 5
        ShipmentUpdated // 6
    }

    struct Transfer {
        uint256 id;
        uint256 batchId;
        address from;
        address to;
        uint256 quantitySent;
        uint256 quantityReported; // what the receiver counted
        uint256 quantityAccepted; // what was credited to the receiver's stock
        uint64 dispatchedAt;
        uint64 expectedBy; // agreed delivery deadline (unix seconds)
        uint64 receivedAt;
        TransferStatus status;
        uint32 exceptionCount;
        bytes32 docHash; // SHA-256 of the delivery note held off chain
        address transporter; // address(0) = sender delivers itself
        ShipmentStage shipmentStage;
        uint64 stageUpdatedAt;
    }

    struct Correction {
        uint256 transferId;
        uint256 reportedQuantity;
        uint256 acceptedQuantity;
        address recordedBy;
        uint64 recordedAt;
        string reason;
    }

    struct ExceptionRecord {
        uint256 transferId;
        ExceptionType exceptionType;
        address reportedBy;
        uint64 reportedAt;
        string reason;
    }

    struct CustodyEvent {
        EventType eventType;
        uint256 refId; // transferId (0 for usage events)
        address actor; // wallet that signed the action
        address counterparty; // other party, or address(0)
        uint256 quantity;
        uint64 timestamp;
        bytes32 dataHash; // docHash, or keccak256 of the reason/note text
        bytes32 prevHash; // previous event's hash (first event: batch registrationHash)
        bytes32 eventHash; // hashEvent(batchId, this event)
    }

    BatchRegistry public immutable batchRegistry;

    uint256 public transferCount;
    mapping(uint256 => Transfer) private _transfers;
    mapping(uint256 => ExceptionRecord[]) private _exceptions; // transferId => exceptions
    mapping(uint256 => Correction) private _corrections; // transferId => correction (at most one)

    mapping(uint256 => mapping(address => uint256)) private _balances; // batchId => holder => usable stock
    mapping(uint256 => bool) private _initialised; // supplier balance created on first dispatch
    mapping(uint256 => uint256) public writtenOff; // batchId => quantity lost in settled disputes
    mapping(uint256 => mapping(address => uint256)) public usedQuantity; // batchId => restaurant => used

    mapping(uint256 => uint256[]) private _batchTransfers;
    mapping(uint256 => address[]) private _batchRecipients; // restaurants the batch was dispatched to
    mapping(uint256 => mapping(address => bool)) private _isRecipient;
    mapping(address => uint256[]) private _incoming;
    mapping(address => uint256[]) private _outgoing;
    mapping(address => uint256[]) private _assigned; // transporter => transfers
    mapping(uint256 => CustodyEvent[]) private _events;

    event TransferCreated(
        uint256 indexed transferId,
        uint256 indexed batchId,
        address indexed from,
        address to,
        address transporter,
        uint256 quantity,
        uint64 expectedBy,
        bytes32 docHash
    );
    event ShipmentStatusUpdated(
        uint256 indexed transferId,
        uint256 indexed batchId,
        address indexed transporter,
        ShipmentStage stage,
        string note
    );
    event ReceiptConfirmed(uint256 indexed transferId, uint256 indexed batchId, address indexed receiver, uint256 quantity);
    event ReceiptDisputed(
        uint256 indexed transferId,
        uint256 indexed batchId,
        address indexed receiver,
        uint256 quantitySent,
        uint256 quantityReported,
        string reason
    );
    event CorrectionRecorded(
        uint256 indexed transferId,
        uint256 indexed batchId,
        address indexed recordedBy,
        uint256 acceptedQuantity,
        uint256 writtenOffQuantity,
        string reason
    );
    event UsageRecorded(uint256 indexed batchId, address indexed restaurant, uint256 quantity, string note);
    event ExceptionFlagged(
        uint256 indexed transferId,
        uint256 indexed batchId,
        address indexed reportedBy,
        ExceptionType exceptionType,
        string reason
    );
    event CustodyEventRecorded(uint256 indexed batchId, uint256 indexed index, EventType eventType, bytes32 eventHash);

    error TransferNotFound(uint256 transferId);
    error BatchNotActive(uint256 batchId);
    error NotDispatcher(address account);
    error InvalidRoute(address from, address to);
    error InvalidQuantity();
    error InsufficientBalance(uint256 available, uint256 requested);
    error InvalidDeadline();
    error NotReceiver(address account);
    error NotSenderOrQualityOfficer(address account);
    error NotTransferParty(address account);
    error WrongStatus(TransferStatus current);
    error NotOverdue(uint64 expectedBy);
    error EmptyReason();
    error InvalidTransporter(address account);
    error NotTransporter(address account);
    error InvalidStage(ShipmentStage current, ShipmentStage requested);

    constructor(address accessRegistry_, address batchRegistry_) AccessControlled(accessRegistry_) {
        batchRegistry = BatchRegistry(batchRegistry_);
    }

    // ------------------------------------------------------------------
    // F3 - dispatch (signed handover)
    // ------------------------------------------------------------------

    /**
     * @notice Dispatch part of a batch. Allowed routes:
     *         supplier -> distribution centre, distribution centre -> restaurant.
     *         The quantity leaves the sender's stock immediately (it is "in transit").
     * @param transporter wallet with TRANSPORTER_ROLE that carries the goods, or address(0)
     *        when the sender delivers itself.
     */
    function createTransfer(
        uint256 batchId,
        address to,
        uint256 quantity,
        uint64 expectedBy,
        bytes32 docHash,
        address transporter
    ) external returns (uint256 transferId) {
        BatchRegistry.Batch memory batch = batchRegistry.getBatch(batchId); // reverts if unknown
        if (batch.status != BatchRegistry.BatchStatus.Active) revert BatchNotActive(batchId);
        _checkRoute(msg.sender, to);
        if (transporter != address(0) && !_hasRole(Roles.TRANSPORTER, transporter)) {
            revert InvalidTransporter(transporter);
        }
        if (quantity == 0) revert InvalidQuantity();
        if (expectedBy <= block.timestamp) revert InvalidDeadline();

        _initialiseBatch(batchId, batch.supplier, batch.quantity);
        uint256 available = _balances[batchId][msg.sender];
        if (quantity > available) revert InsufficientBalance(available, quantity);
        _balances[batchId][msg.sender] = available - quantity;

        transferId = ++transferCount;
        Transfer storage t = _transfers[transferId];
        t.id = transferId;
        t.batchId = batchId;
        t.from = msg.sender;
        t.to = to;
        t.quantitySent = quantity;
        t.dispatchedAt = uint64(block.timestamp);
        t.expectedBy = expectedBy;
        t.status = TransferStatus.InTransit;
        t.docHash = docHash;
        t.transporter = transporter;
        t.shipmentStage = ShipmentStage.AwaitingPickup;
        t.stageUpdatedAt = uint64(block.timestamp);

        _batchTransfers[batchId].push(transferId);
        _outgoing[msg.sender].push(transferId);
        _incoming[to].push(transferId);
        if (transporter != address(0)) _assigned[transporter].push(transferId);
        _addRecipient(batchId, to); // listed at dispatch, so withdrawal notices also reach in-transit deliveries

        emit TransferCreated(transferId, batchId, msg.sender, to, transporter, quantity, expectedBy, docHash);
        _recordEvent(batchId, EventType.Dispatched, transferId, msg.sender, to, quantity, docHash);
    }

    /**
     * @notice The assigned transporter reports shipment progress (proposal section 1.3).
     *         Stages only move forward and only while the transfer is in transit.
     *         This does not change custody: the receiver still signs the receipt.
     */
    function updateShipmentStatus(uint256 transferId, ShipmentStage stage, string calldata note) external {
        Transfer storage t = _getTransfer(transferId);
        if (msg.sender != t.transporter || !_hasRole(Roles.TRANSPORTER, msg.sender)) revert NotTransporter(msg.sender);
        if (t.status != TransferStatus.InTransit) revert WrongStatus(t.status);
        if (stage <= t.shipmentStage) revert InvalidStage(t.shipmentStage, stage);

        t.shipmentStage = stage;
        t.stageUpdatedAt = uint64(block.timestamp);

        emit ShipmentStatusUpdated(transferId, t.batchId, msg.sender, stage, note);
        _recordEvent(
            t.batchId,
            EventType.ShipmentUpdated,
            transferId,
            msg.sender,
            t.to,
            0,
            keccak256(abi.encode(stage, note))
        );
    }

    // ------------------------------------------------------------------
    // F2 - receipt reconciliation
    // ------------------------------------------------------------------

    /// @notice Receiver confirms the full dispatched quantity arrived. Stock is credited.
    function confirmReceipt(uint256 transferId) external {
        Transfer storage t = _getTransfer(transferId);
        if (msg.sender != t.to) revert NotReceiver(msg.sender);
        if (t.status != TransferStatus.InTransit) revert WrongStatus(t.status);

        t.status = TransferStatus.Received;
        t.quantityReported = t.quantitySent;
        t.quantityAccepted = t.quantitySent;
        t.receivedAt = uint64(block.timestamp);
        _balances[t.batchId][t.to] += t.quantitySent;

        emit ReceiptConfirmed(transferId, t.batchId, t.to, t.quantitySent);
        _recordEvent(t.batchId, EventType.Received, transferId, t.to, t.from, t.quantitySent, t.docHash);
    }

    /**
     * @notice Receiver reports a shortfall (e.g. 90 counted against 100 dispatched).
     *         Nothing is credited to stock until recordCorrection settles the dispute.
     */
    function disputeReceipt(uint256 transferId, uint256 quantityReported, string calldata reason) external {
        Transfer storage t = _getTransfer(transferId);
        if (msg.sender != t.to) revert NotReceiver(msg.sender);
        if (t.status != TransferStatus.InTransit) revert WrongStatus(t.status);
        if (quantityReported >= t.quantitySent) revert InvalidQuantity();
        if (bytes(reason).length == 0) revert EmptyReason();

        t.status = TransferStatus.Disputed;
        t.quantityReported = quantityReported;
        t.receivedAt = uint64(block.timestamp);

        emit ReceiptDisputed(transferId, t.batchId, t.to, t.quantitySent, quantityReported, reason);
        _recordEvent(t.batchId, EventType.Disputed, transferId, t.to, t.from, quantityReported, keccak256(bytes(reason)));
    }

    /**
     * @notice Settle a disputed receipt. The sender can only acknowledge the receiver's count
     *         (acceptedQuantity == quantityReported). Any other figure, e.g. after a recount,
     *         needs a quality officer. The accepted quantity is credited to the receiver and
     *         the rest is written off. The original figures stay unchanged.
     */
    function recordCorrection(uint256 transferId, uint256 acceptedQuantity, string calldata reason) external {
        Transfer storage t = _getTransfer(transferId);
        if (msg.sender != t.from && !_hasRole(Roles.QUALITY_OFFICER, msg.sender)) {
            revert NotSenderOrQualityOfficer(msg.sender);
        }
        if (t.status != TransferStatus.Disputed) revert WrongStatus(t.status);
        if (acceptedQuantity > t.quantitySent) revert InvalidQuantity();
        if (msg.sender == t.from && acceptedQuantity != t.quantityReported) revert InvalidQuantity();
        if (bytes(reason).length == 0) revert EmptyReason();

        uint256 shortfall = t.quantitySent - acceptedQuantity;
        t.quantityAccepted = acceptedQuantity;
        t.status = TransferStatus.Resolved;
        _balances[t.batchId][t.to] += acceptedQuantity;
        writtenOff[t.batchId] += shortfall;

        _corrections[transferId] = Correction(
            transferId,
            t.quantityReported,
            acceptedQuantity,
            msg.sender,
            uint64(block.timestamp),
            reason
        );

        emit CorrectionRecorded(transferId, t.batchId, msg.sender, acceptedQuantity, shortfall, reason);
        _recordEvent(t.batchId, EventType.Corrected, transferId, msg.sender, t.to, acceptedQuantity, keccak256(bytes(reason)));
    }

    /// @notice Restaurant records ingredients taken from its stock. Blocked if the batch is on hold or withdrawn.
    function recordUsage(uint256 batchId, uint256 quantity, string calldata note) external onlyRole(Roles.RESTAURANT) {
        if (!batchRegistry.isActive(batchId)) revert BatchNotActive(batchId);
        if (quantity == 0) revert InvalidQuantity();
        uint256 available = _balances[batchId][msg.sender];
        if (quantity > available) revert InsufficientBalance(available, quantity);

        _balances[batchId][msg.sender] = available - quantity;
        usedQuantity[batchId][msg.sender] += quantity;

        emit UsageRecorded(batchId, msg.sender, quantity, note);
        _recordEvent(batchId, EventType.Used, 0, msg.sender, address(0), quantity, keccak256(bytes(note)));
    }

    // ------------------------------------------------------------------
    // F3 - delivery exceptions
    // ------------------------------------------------------------------

    /**
     * @notice Sender, receiver, assigned transporter or a quality officer flags a problem with a transfer.
     *         Delayed / Missing can only be flagged while in transit and after expectedBy.
     */
    function flagException(uint256 transferId, ExceptionType exceptionType, string calldata reason) external {
        Transfer storage t = _getTransfer(transferId);
        bool party = msg.sender == t.from ||
            msg.sender == t.to ||
            (t.transporter != address(0) && msg.sender == t.transporter);
        if (!party && !_hasRole(Roles.QUALITY_OFFICER, msg.sender)) revert NotTransferParty(msg.sender);
        if (exceptionType == ExceptionType.Delayed || exceptionType == ExceptionType.Missing) {
            if (t.status != TransferStatus.InTransit) revert WrongStatus(t.status);
            if (block.timestamp <= t.expectedBy) revert NotOverdue(t.expectedBy);
        }
        if (bytes(reason).length == 0) revert EmptyReason();

        _exceptions[transferId].push(
            ExceptionRecord(transferId, exceptionType, msg.sender, uint64(block.timestamp), reason)
        );
        t.exceptionCount += 1;

        emit ExceptionFlagged(transferId, t.batchId, msg.sender, exceptionType, reason);
        _recordEvent(
            t.batchId,
            EventType.ExceptionFlagged,
            transferId,
            msg.sender,
            address(0),
            0,
            keccak256(abi.encode(exceptionType, reason))
        );
    }

    // ------------------------------------------------------------------
    // Views - F1 tracing and dashboards
    // ------------------------------------------------------------------

    function getTransfer(uint256 transferId) external view returns (Transfer memory) {
        return _getTransfer(transferId);
    }

    function getBatchTransfers(uint256 batchId) external view returns (uint256[] memory) {
        return _batchTransfers[batchId];
    }

    /// @notice F1/F5: every restaurant the batch was dispatched to (in transit, received or disputed).
    function getBatchRecipients(uint256 batchId) external view returns (address[] memory) {
        return _batchRecipients[batchId];
    }

    function getIncomingTransfers(address account) external view returns (uint256[] memory) {
        return _incoming[account];
    }

    function getOutgoingTransfers(address account) external view returns (uint256[] memory) {
        return _outgoing[account];
    }

    /// @notice Transfers a transporter has been assigned to (transporter dashboard).
    function getTransporterTransfers(address transporter) external view returns (uint256[] memory) {
        return _assigned[transporter];
    }

    /// @notice Usable stock of a batch held by an account (in-transit and disputed quantities excluded).
    function balanceOf(uint256 batchId, address holder) external view returns (uint256) {
        if (!_initialised[batchId]) {
            if (!batchRegistry.exists(batchId)) return 0;
            BatchRegistry.Batch memory b = batchRegistry.getBatch(batchId);
            return holder == b.supplier ? b.quantity : 0;
        }
        return _balances[batchId][holder];
    }

    /// @notice True when a transfer is still in transit after its agreed deadline (shown as "Delayed").
    function isOverdue(uint256 transferId) external view returns (bool) {
        Transfer storage t = _getTransfer(transferId);
        return t.status == TransferStatus.InTransit && block.timestamp > t.expectedBy;
    }

    function getExceptions(uint256 transferId) external view returns (ExceptionRecord[] memory) {
        return _exceptions[transferId];
    }

    function getCorrection(uint256 transferId) external view returns (bool found, Correction memory correction) {
        correction = _corrections[transferId];
        found = correction.recordedAt != 0;
    }

    // ------------------------------------------------------------------
    // Views - tamper-evident history
    // ------------------------------------------------------------------

    function getCustodyEvents(uint256 batchId) external view returns (CustodyEvent[] memory) {
        return _events[batchId];
    }

    function getCustodyEventCount(uint256 batchId) external view returns (uint256) {
        return _events[batchId].length;
    }

    /// @notice Hash of the latest custody event, or bytes32(0) if the batch has none yet.
    function getLatestEventHash(uint256 batchId) external view returns (bytes32) {
        uint256 n = _events[batchId].length;
        return n == 0 ? bytes32(0) : _events[batchId][n - 1].eventHash;
    }

    /**
     * @notice The hash formula for one custody event. Off-chain code can recompute it with
     *         keccak256(abi.encode(batchId, eventType, refId, actor, counterparty, quantity,
     *         timestamp, dataHash, prevHash)).
     */
    function hashEvent(uint256 batchId, CustodyEvent memory e) public pure returns (bytes32) {
        return
            keccak256(
                abi.encode(
                    batchId,
                    e.eventType,
                    e.refId,
                    e.actor,
                    e.counterparty,
                    e.quantity,
                    e.timestamp,
                    e.dataHash,
                    e.prevHash
                )
            );
    }

    /**
     * @notice Check an off-chain copy of a batch history (e.g. rows from the database)
     *         against the chain. Each event's hash is recomputed from the copy's fields and
     *         compared with the hash stored on chain.
     * @return valid true if every event matches
     * @return firstMismatch index of the first changed event (equals the on-chain count when valid)
     */
    function verifyEvents(
        uint256 batchId,
        CustodyEvent[] calldata offChainCopy
    ) external view returns (bool valid, uint256 firstMismatch) {
        if (!batchRegistry.exists(batchId)) return (false, 0);
        CustodyEvent[] storage stored = _events[batchId];
        uint256 n = stored.length;
        uint256 m = offChainCopy.length;
        uint256 common = n < m ? n : m;

        for (uint256 i = 0; i < common; i++) {
            CustodyEvent memory e = offChainCopy[i];
            e.prevHash = stored[i].prevHash; // check each row's own fields
            if (hashEvent(batchId, e) != stored[i].eventHash) return (false, i);
        }
        if (n != m) return (false, common); // rows missing or extra rows added
        return (true, n);
    }

    // ------------------------------------------------------------------
    // Internal
    // ------------------------------------------------------------------

    function _checkRoute(address from, address to) private view {
        if (to == address(0) || to == from) revert InvalidRoute(from, to);
        bool ok;
        if (_hasRole(Roles.SUPPLIER, from)) {
            ok = _hasRole(Roles.DISTRIBUTION_CENTRE, to);
        } else if (_hasRole(Roles.DISTRIBUTION_CENTRE, from)) {
            ok = _hasRole(Roles.RESTAURANT, to);
        } else {
            revert NotDispatcher(from);
        }
        if (!ok) revert InvalidRoute(from, to);
    }

    function _initialiseBatch(uint256 batchId, address supplier, uint256 quantity) private {
        if (!_initialised[batchId]) {
            _initialised[batchId] = true;
            _balances[batchId][supplier] = quantity;
        }
    }

    /// @dev Only restaurants are listed (the DC in a supplier -> DC transfer is not a recipient).
    function _addRecipient(uint256 batchId, address account) private {
        if (!_isRecipient[batchId][account] && _hasRole(Roles.RESTAURANT, account)) {
            _isRecipient[batchId][account] = true;
            _batchRecipients[batchId].push(account);
        }
    }

    function _getTransfer(uint256 transferId) private view returns (Transfer storage) {
        if (transferId == 0 || transferId > transferCount) revert TransferNotFound(transferId);
        return _transfers[transferId];
    }

    function _recordEvent(
        uint256 batchId,
        EventType eventType,
        uint256 refId,
        address actor,
        address counterparty,
        uint256 quantity,
        bytes32 dataHash
    ) private {
        CustodyEvent[] storage list = _events[batchId];
        CustodyEvent memory e;
        e.eventType = eventType;
        e.refId = refId;
        e.actor = actor;
        e.counterparty = counterparty;
        e.quantity = quantity;
        e.timestamp = uint64(block.timestamp);
        e.dataHash = dataHash;
        e.prevHash = list.length == 0
            ? batchRegistry.registrationHashOf(batchId)
            : list[list.length - 1].eventHash;
        e.eventHash = hashEvent(batchId, e);
        list.push(e);
        emit CustodyEventRecorded(batchId, list.length - 1, eventType, e.eventHash);
    }
}
