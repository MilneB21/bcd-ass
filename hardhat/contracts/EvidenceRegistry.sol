// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControlled} from "./AccessControlled.sol";
import {BatchRegistry} from "./BatchRegistry.sol";
import {Roles} from "./Roles.sol";

/**
 * @title EvidenceRegistry
 * @notice Append-only commitments to food quality evidence (Feature 4).
 *         Files, certificates and full sensor logs remain in the off-chain database.
 *         Their SHA-256 digests are calculated by Member 2's API and passed in as bytes32.
 *         A matching digest proves file integrity against the registered commitment, NOT
 *         that the original document was issued by a legitimate certification body.
 */
contract EvidenceRegistry is AccessControlled {
    struct Document {
        uint256 id;
        uint256 batchId;
        string documentType;
        bytes32 sha256Digest;
        address registeredBy;
        uint64 registeredAt;
    }

    struct QualityCheck {
        uint256 id;
        uint256 batchId;
        string checkType;
        int32 temperatureDeciCelsius; // e.g. 45 represents 4.5 degrees Celsius
        bool passed; // reporter's assertion; not independently sensor-verified
        bytes32 sha256Digest; // digest of the detailed check stored off-chain
        address recordedBy;
        uint64 recordedAt;
    }

    BatchRegistry public immutable batchRegistry;
    uint256 public documentCount;
    uint256 public qualityCheckCount;

    mapping(uint256 => Document) private _documents;
    mapping(uint256 => QualityCheck) private _checks;
    mapping(uint256 => uint256[]) private _batchDocuments;
    mapping(uint256 => uint256[]) private _batchChecks;

    event DocumentRegistered(
        uint256 indexed documentId,
        uint256 indexed batchId,
        address indexed registeredBy,
        string documentType,
        bytes32 sha256Digest
    );
    event QualityCheckRecorded(
        uint256 indexed checkId,
        uint256 indexed batchId,
        address indexed recordedBy,
        string checkType,
        int32 temperatureDeciCelsius,
        bool passed,
        bytes32 sha256Digest
    );

    error ZeroBatchRegistry();
    error InvalidDigest();
    error EmptyEvidenceType();
    error DocumentNotFound(uint256 documentId);
    error QualityCheckNotFound(uint256 checkId);
    error UnauthorisedContributor(address account);

    constructor(address registry, address batches) AccessControlled(registry) {
        if (batches == address(0)) revert ZeroBatchRegistry();
        batchRegistry = BatchRegistry(batches);
    }

    modifier onlyContributor() {
        if (
            !_hasRole(Roles.SUPPLIER, msg.sender) &&
            !_hasRole(Roles.TRANSPORTER, msg.sender) &&
            !_hasRole(Roles.DISTRIBUTION_CENTRE, msg.sender) &&
            !_hasRole(Roles.RESTAURANT, msg.sender) &&
            !_hasRole(Roles.QUALITY_OFFICER, msg.sender)
        ) revert UnauthorisedContributor(msg.sender);
        _;
    }

    /// @notice Link a certificate, inspection file or storage record to an existing batch.
    function registerDocument(
        uint256 batchId,
        string calldata documentType,
        bytes32 sha256Digest
    ) external onlyContributor returns (uint256 documentId) {
        batchRegistry.getBatch(batchId); // reverts for unknown batches
        if (bytes(documentType).length == 0) revert EmptyEvidenceType();
        if (sha256Digest == bytes32(0)) revert InvalidDigest();

        documentId = ++documentCount;
        _documents[documentId] = Document({
            id: documentId,
            batchId: batchId,
            documentType: documentType,
            sha256Digest: sha256Digest,
            registeredBy: msg.sender,
            registeredAt: uint64(block.timestamp)
        });
        _batchDocuments[batchId].push(documentId);
        emit DocumentRegistered(documentId, batchId, msg.sender, documentType, sha256Digest);
    }

    /**
     * @notice Register a signed inspection result. Measurement evidence stays off chain.
     * @dev This stores what the reporter attests, not automatically verified sensor truth.
     */
    function recordQualityCheck(
        uint256 batchId,
        string calldata checkType,
        int32 temperatureDeciCelsius,
        bool passed,
        bytes32 sha256Digest
    ) external onlyContributor returns (uint256 checkId) {
        batchRegistry.getBatch(batchId);
        if (bytes(checkType).length == 0) revert EmptyEvidenceType();
        if (sha256Digest == bytes32(0)) revert InvalidDigest();

        checkId = ++qualityCheckCount;
        _checks[checkId] = QualityCheck({
            id: checkId,
            batchId: batchId,
            checkType: checkType,
            temperatureDeciCelsius: temperatureDeciCelsius,
            passed: passed,
            sha256Digest: sha256Digest,
            recordedBy: msg.sender,
            recordedAt: uint64(block.timestamp)
        });
        _batchChecks[batchId].push(checkId);
        emit QualityCheckRecorded(checkId, batchId, msg.sender, checkType, temperatureDeciCelsius, passed, sha256Digest);
    }

    /// @notice Anyone, including an auditor, can verify a SHA-256 digest of a file.
    function verifyDigest(uint256 documentId, bytes32 candidateDigest) external view returns (bool) {
        Document storage d = _getDocument(documentId);
        return candidateDigest == d.sha256Digest;
    }

    function verifyQualityCheckDigest(uint256 checkId, bytes32 candidateDigest) external view returns (bool) {
        QualityCheck storage c = _getQualityCheck(checkId);
        return candidateDigest == c.sha256Digest;
    }

    function getDocument(uint256 documentId) external view returns (Document memory) {
        return _getDocument(documentId);
    }

    function getQualityCheck(uint256 checkId) external view returns (QualityCheck memory) {
        return _getQualityCheck(checkId);
    }

    function getBatchDocumentIds(uint256 batchId) external view returns (uint256[] memory) {
        return _batchDocuments[batchId];
    }

    function getBatchQualityCheckIds(uint256 batchId) external view returns (uint256[] memory) {
        return _batchChecks[batchId];
    }

    function _getDocument(uint256 id) private view returns (Document storage) {
        if (id == 0 || id > documentCount) revert DocumentNotFound(id);
        return _documents[id];
    }

    function _getQualityCheck(uint256 id) private view returns (QualityCheck storage) {
        if (id == 0 || id > qualityCheckCount) revert QualityCheckNotFound(id);
        return _checks[id];
    }
}
