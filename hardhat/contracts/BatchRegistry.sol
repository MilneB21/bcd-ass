// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControlled} from "./AccessControlled.sol";
import {Roles} from "./Roles.sol";

/**
 * @title BatchRegistry
 * @notice Product catalogue and ingredient batch register (Features 1-3 foundation).
 *         Only identifiers, quantities, dates, status and a SHA-256 digest of the
 *         full off-chain record are stored here. Invoices and other details stay in
 *         the database (proposal section 5.2).
 */
contract BatchRegistry is AccessControlled {
    enum BatchStatus {
        Active, // 0 - can be dispatched and used
        OnHold, // 1 - quality hold: no dispatch, no usage
        Withdrawn // 2 - withdrawn from use (final: cannot be changed back)
    }

    struct Product {
        uint256 id;
        string name;
        string unit; // e.g. "case", "kg" - all quantities are whole numbers of this unit
        uint64 createdAt;
    }

    struct Batch {
        uint256 id;
        uint256 productId;
        string lotCode; // supplier's lot number, unique, e.g. "CHK-2026-0001"
        address supplier;
        uint256 quantity; // whole units of the product's unit
        uint64 productionDate; // unix seconds
        uint64 expiryDate; // unix seconds
        uint64 registeredAt; // unix seconds
        BatchStatus status;
        bytes32 dataHash; // SHA-256 of the off-chain batch record (computed by the API)
        bytes32 registrationHash; // keccak256 of the fields above - start of the custody hash chain
    }

    uint256 public productCount;
    uint256 public batchCount;

    mapping(uint256 => Product) private _products;
    mapping(uint256 => Batch) private _batches;
    mapping(bytes32 => uint256) private _batchIdByLot; // keccak256(lotCode) => batchId

    event ProductRegistered(uint256 indexed productId, string name, string unit);
    event BatchRegistered(
        uint256 indexed batchId,
        uint256 indexed productId,
        address indexed supplier,
        string lotCode,
        uint256 quantity,
        bytes32 dataHash,
        bytes32 registrationHash
    );
    event BatchStatusChanged(
        uint256 indexed batchId,
        BatchStatus previousStatus,
        BatchStatus newStatus,
        address indexed changedBy,
        string reason
    );

    error EmptyField();
    error ProductNotFound(uint256 productId);
    error BatchNotFound(uint256 batchId);
    error DuplicateLotCode(string lotCode);
    error InvalidQuantity();
    error InvalidDates();
    error StatusUnchanged();
    error AlreadyWithdrawn(uint256 batchId);

    constructor(address accessRegistry_) AccessControlled(accessRegistry_) {}

    // ------------------------------------------------------------------
    // Writes
    // ------------------------------------------------------------------

    /// @notice Admin adds an ingredient type to the catalogue. Ids start at 1.
    function registerProduct(
        string calldata name,
        string calldata unit
    ) external onlyRole(Roles.ADMIN) returns (uint256 productId) {
        if (bytes(name).length == 0 || bytes(unit).length == 0) revert EmptyField();
        productId = ++productCount;
        _products[productId] = Product(productId, name, unit, uint64(block.timestamp));
        emit ProductRegistered(productId, name, unit);
    }

    /// @notice Supplier registers a new ingredient batch. The supplier starts holding the full quantity.
    function registerBatch(
        uint256 productId,
        string calldata lotCode,
        uint256 quantity,
        uint64 productionDate,
        uint64 expiryDate,
        bytes32 dataHash
    ) external onlyRole(Roles.SUPPLIER) returns (uint256 batchId) {
        if (_products[productId].id == 0) revert ProductNotFound(productId);
        if (bytes(lotCode).length == 0) revert EmptyField();
        bytes32 lotKey = keccak256(bytes(lotCode));
        if (_batchIdByLot[lotKey] != 0) revert DuplicateLotCode(lotCode);
        if (quantity == 0) revert InvalidQuantity();
        if (
            productionDate == 0 ||
            productionDate > block.timestamp ||
            expiryDate <= block.timestamp ||
            expiryDate <= productionDate
        ) {
            revert InvalidDates();
        }
        if (dataHash == bytes32(0)) revert EmptyField();

        batchId = ++batchCount;
        _batchIdByLot[lotKey] = batchId;

        Batch storage b = _batches[batchId];
        b.id = batchId;
        b.productId = productId;
        b.lotCode = lotCode;
        b.supplier = msg.sender;
        b.quantity = quantity;
        b.productionDate = productionDate;
        b.expiryDate = expiryDate;
        b.registeredAt = uint64(block.timestamp);
        b.status = BatchStatus.Active;
        b.dataHash = dataHash;
        b.registrationHash = keccak256(
            abi.encode(
                b.id,
                b.productId,
                b.lotCode,
                b.supplier,
                b.quantity,
                b.productionDate,
                b.expiryDate,
                b.registeredAt,
                b.dataHash
            )
        );

        emit BatchRegistered(batchId, productId, msg.sender, lotCode, quantity, dataHash, b.registrationHash);
    }

    /**
     * @notice Quality officer puts a batch on hold, releases it (OnHold -> Active) or withdraws it.
     *         Withdrawn is final, so a withdrawal can't be undone.
     */
    function updateBatchStatus(
        uint256 batchId,
        BatchStatus newStatus,
        string calldata reason
    ) external onlyRole(Roles.QUALITY_OFFICER) {
        Batch storage b = _getBatch(batchId);
        if (b.status == BatchStatus.Withdrawn) revert AlreadyWithdrawn(batchId);
        if (b.status == newStatus) revert StatusUnchanged();
        if (bytes(reason).length == 0) revert EmptyField();
        BatchStatus previous = b.status;
        b.status = newStatus;
        emit BatchStatusChanged(batchId, previous, newStatus, msg.sender, reason);
    }

    // ------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------

    function getProduct(uint256 productId) external view returns (Product memory) {
        if (_products[productId].id == 0) revert ProductNotFound(productId);
        return _products[productId];
    }

    function getBatch(uint256 batchId) external view returns (Batch memory) {
        return _getBatch(batchId);
    }

    /// @return batchId, or 0 if the lot code has not been registered.
    function getBatchIdByLotCode(string calldata lotCode) external view returns (uint256) {
        return _batchIdByLot[keccak256(bytes(lotCode))];
    }

    function exists(uint256 batchId) public view returns (bool) {
        return batchId != 0 && batchId <= batchCount;
    }

    function isActive(uint256 batchId) external view returns (bool) {
        return exists(batchId) && _batches[batchId].status == BatchStatus.Active;
    }

    function registrationHashOf(uint256 batchId) external view returns (bytes32) {
        return _getBatch(batchId).registrationHash;
    }

    // ------------------------------------------------------------------
    // Internal
    // ------------------------------------------------------------------

    function _getBatch(uint256 batchId) private view returns (Batch storage) {
        if (!exists(batchId)) revert BatchNotFound(batchId);
        return _batches[batchId];
    }
}
