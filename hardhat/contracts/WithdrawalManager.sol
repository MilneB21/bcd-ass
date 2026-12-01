// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControlled} from "./AccessControlled.sol";
import {BatchRegistry} from "./BatchRegistry.sol";
import {CustodyLedger} from "./CustodyLedger.sol";
import {Roles} from "./Roles.sol";

/**
 * @title WithdrawalManager
 * @notice Quality holds, affected-restaurant notices and acknowledgements (F5).
 *         Recipients are snapshotted from the CustodyLedger at the time of issue,
 *         including shipments that are still in transit or disputed.
 *
 * @dev The deployment registers THIS contract as a QUALITY_OFFICER organisation
 *      so batch status changes and notice creation happen in one transaction.
 *      External users still must hold the QUALITY_OFFICER role to issue a notice.
 */
contract WithdrawalManager is AccessControlled {
    struct Withdrawal {
        uint256 id;
        uint256 batchId;
        address issuedBy;
        string reason;
        uint64 issuedAt;
        uint64 closedAt; // 0 until all targets have acknowledged and a quality officer closes
        uint256 acknowledgedCount;
    }

    BatchRegistry public immutable batchRegistry;
    CustodyLedger public immutable custodyLedger;
    uint256 public withdrawalCount;

    mapping(uint256 => Withdrawal) private _withdrawals;
    mapping(uint256 => address[]) private _recipients;
    mapping(uint256 => mapping(address => bool)) private _isRecipient;
    mapping(uint256 => mapping(address => uint64)) private _acknowledgedAt;
    mapping(uint256 => uint256) public withdrawalIdByBatch;

    event BatchHoldPlaced(uint256 indexed batchId, address indexed officer, string reason);
    event BatchHoldReleased(uint256 indexed batchId, address indexed officer, string reason);
    event WithdrawalIssued(uint256 indexed withdrawalId, uint256 indexed batchId, address indexed officer, uint256 recipients, string reason);
    event RestaurantNotified(uint256 indexed withdrawalId, address indexed restaurant);
    event WithdrawalAcknowledged(uint256 indexed withdrawalId, address indexed restaurant, uint64 acknowledgedAt);
    event WithdrawalClosed(uint256 indexed withdrawalId, address indexed officer, uint64 closedAt);

    error ZeroDependencyAddress();
    error EmptyReason();
    error WithdrawalAlreadyIssued(uint256 batchId);
    error WithdrawalNotFound(uint256 withdrawalId);
    error NotNotifiedRestaurant(address account);
    error AlreadyAcknowledged(address account);
    error WithdrawalAlreadyClosed(uint256 withdrawalId);
    error OutstandingAcknowledgements(uint256 remaining);

    constructor(address registry, address batches, address ledger) AccessControlled(registry) {
        if (batches == address(0) || ledger == address(0)) revert ZeroDependencyAddress();
        batchRegistry = BatchRegistry(batches);
        custodyLedger = CustodyLedger(ledger);
    }

    /// @notice Put a batch on hold; it cannot be dispatched or used while on hold.
    function placeHold(uint256 batchId, string calldata reason) external onlyRole(Roles.QUALITY_OFFICER) {
        if (bytes(reason).length == 0) revert EmptyReason();
        batchRegistry.updateBatchStatus(batchId, BatchRegistry.BatchStatus.OnHold, reason);
        emit BatchHoldPlaced(batchId, msg.sender, reason);
    }

    /// @notice Release an OnHold batch after a quality review (a withdrawn batch cannot be released).
    function releaseHold(uint256 batchId, string calldata reason) external onlyRole(Roles.QUALITY_OFFICER) {
        if (bytes(reason).length == 0) revert EmptyReason();
        batchRegistry.updateBatchStatus(batchId, BatchRegistry.BatchStatus.Active, reason);
        emit BatchHoldReleased(batchId, msg.sender, reason);
    }

    /**
     * @notice Atomically withdraw a batch and issue notices to all known restaurant recipients.
     * @dev The BatchRegistry's Withdrawn status is irreversible. This is deliberate: closing
     *      the notification workflow does NOT restore the batch to Active.
     */
    function issueWithdrawal(
        uint256 batchId,
        string calldata reason
    ) external onlyRole(Roles.QUALITY_OFFICER) returns (uint256 withdrawalId) {
        if (bytes(reason).length == 0) revert EmptyReason();
        if (withdrawalIdByBatch[batchId] != 0) revert WithdrawalAlreadyIssued(batchId);

        BatchRegistry.Batch memory batch = batchRegistry.getBatch(batchId); // verify the batch exists
        address[] memory recipients = custodyLedger.getBatchRecipients(batchId);

        // If another quality officer already withdrew the batch directly, still permit
        // one notification round, but never attempt to reverse that final status.
        if (batch.status != BatchRegistry.BatchStatus.Withdrawn) {
            batchRegistry.updateBatchStatus(batchId, BatchRegistry.BatchStatus.Withdrawn, reason);
        }

        withdrawalId = ++withdrawalCount;
        withdrawalIdByBatch[batchId] = withdrawalId;
        _withdrawals[withdrawalId] = Withdrawal({
            id: withdrawalId,
            batchId: batchId,
            issuedBy: msg.sender,
            reason: reason,
            issuedAt: uint64(block.timestamp),
            closedAt: 0,
            acknowledgedCount: 0
        });

        for (uint256 i = 0; i < recipients.length; ++i) {
            address restaurant = recipients[i];
            if (_isRecipient[withdrawalId][restaurant]) continue;
            _isRecipient[withdrawalId][restaurant] = true;
            _recipients[withdrawalId].push(restaurant);
            emit RestaurantNotified(withdrawalId, restaurant);
        }
        emit WithdrawalIssued(withdrawalId, batchId, msg.sender, _recipients[withdrawalId].length, reason);
    }

    function acknowledgeWithdrawal(uint256 withdrawalId) external onlyRole(Roles.RESTAURANT) {
        Withdrawal storage withdrawal = _getWithdrawal(withdrawalId);
        if (withdrawal.closedAt != 0) revert WithdrawalAlreadyClosed(withdrawalId);
        if (!_isRecipient[withdrawalId][msg.sender]) revert NotNotifiedRestaurant(msg.sender);
        if (_acknowledgedAt[withdrawalId][msg.sender] != 0) revert AlreadyAcknowledged(msg.sender);

        uint64 at = uint64(block.timestamp);
        _acknowledgedAt[withdrawalId][msg.sender] = at;
        ++withdrawal.acknowledgedCount;
        emit WithdrawalAcknowledged(withdrawalId, msg.sender, at);
    }

    function closeWithdrawal(uint256 withdrawalId) external onlyRole(Roles.QUALITY_OFFICER) {
        Withdrawal storage withdrawal = _getWithdrawal(withdrawalId);
        if (withdrawal.closedAt != 0) revert WithdrawalAlreadyClosed(withdrawalId);
        uint256 outstanding = _recipients[withdrawalId].length - withdrawal.acknowledgedCount;
        if (outstanding != 0) revert OutstandingAcknowledgements(outstanding);
        withdrawal.closedAt = uint64(block.timestamp);
        emit WithdrawalClosed(withdrawalId, msg.sender, withdrawal.closedAt);
    }

    function getWithdrawal(uint256 withdrawalId) external view returns (Withdrawal memory) {
        return _getWithdrawal(withdrawalId);
    }

    function getWithdrawalRecipients(uint256 withdrawalId) external view returns (address[] memory) {
        _getWithdrawal(withdrawalId);
        return _recipients[withdrawalId];
    }

    function isWithdrawalRecipient(uint256 withdrawalId, address restaurant) external view returns (bool) {
        _getWithdrawal(withdrawalId);
        return _isRecipient[withdrawalId][restaurant];
    }

    /// @return 0 when the restaurant has not acknowledged (or was never a recipient).
    function acknowledgedAt(uint256 withdrawalId, address restaurant) external view returns (uint64) {
        _getWithdrawal(withdrawalId);
        return _acknowledgedAt[withdrawalId][restaurant];
    }

    /// @notice For the quality officer's pending-acknowledgements dashboard.
    function getPendingRecipients(uint256 withdrawalId) external view returns (address[] memory pending) {
        Withdrawal storage withdrawal = _getWithdrawal(withdrawalId);
        address[] storage recipients = _recipients[withdrawalId];
        pending = new address[](recipients.length - withdrawal.acknowledgedCount);
        uint256 n;
        for (uint256 i = 0; i < recipients.length; ++i) {
            if (_acknowledgedAt[withdrawalId][recipients[i]] == 0) {
                pending[n++] = recipients[i];
            }
        }
    }

    function _getWithdrawal(uint256 id) private view returns (Withdrawal storage) {
        if (id == 0 || id > withdrawalCount) revert WithdrawalNotFound(id);
        return _withdrawals[id];
    }
}
