import { createHash } from "node:crypto";
import { readRegistrationDraft } from "./batch-registration.mjs";

export class EvidenceChainError extends Error { name = "EvidenceChainError"; }

const hex32 = /^0x[0-9a-fA-F]{64}$/;

/**
 * Confirm a wallet-signed evidence transaction against the actual deployed
 * contract and an exact file already saved in MySQL by storeBatchEvidence.
 * No registration is marked confirmed from a client's unverified claim.
 */
export async function confirmEvidenceOnChain(database, provider, evidence, chainId, lotCode, txHash, kind) {
  if (!hex32.test(txHash) || !["Document", "QualityCheck"].includes(kind)) {
    throw new EvidenceChainError("Provide a transaction hash and Document or QualityCheck kind.");
  }
  const draft = await readRegistrationDraft(database, lotCode);
  if (draft.submission_status !== "confirmed" || !draft.on_chain_batch_id) {
    throw new EvidenceChainError("Confirm this batch before registering evidence.");
  }
  const batchId = String(draft.on_chain_batch_id);
  if ((await provider.getNetwork()).chainId !== BigInt(chainId)) {
    throw new EvidenceChainError("The receipt belongs to the wrong blockchain.");
  }
  const receipt = await provider.getTransactionReceipt(txHash);
  if (receipt?.status !== 1) {
    throw new EvidenceChainError("The evidence transaction is missing, pending or reverted.");
  }

  const contractAddress = (await evidence.getAddress()).toLowerCase();
  if (receipt.to?.toLowerCase() !== contractAddress) {
    throw new EvidenceChainError("This transaction did not call EvidenceRegistry.");
  }
  const eventName = kind === "Document" ? "DocumentRegistered" : "QualityCheckRecorded";
  const eventTopic = evidence.interface.getEvent(eventName).topicHash;
  const log = receipt.logs.find((entry) =>
    entry.address.toLowerCase() === contractAddress && entry.topics[0] === eventTopic,
  );
  const event = log && evidence.interface.parseLog(log)?.args;
  const recordId = kind === "Document" ? event?.documentId : event?.checkId;
  const actor = kind === "Document" ? event?.registeredBy : event?.recordedBy;
  const recordType = kind === "Document" ? event?.documentType : event?.checkType;
  const digest = event?.sha256Digest;
  if (!event || !recordId || String(event.batchId) !== batchId ||
      actor?.toLowerCase() !== receipt.from.toLowerCase() || !digest || !recordType) {
    throw new EvidenceChainError("The evidence event does not match this batch and signing wallet.");
  }

  // Also check the contract state at the transaction block, not just an event string.
  const recorded = kind === "Document"
    ? await evidence.getDocument(recordId, { blockTag: receipt.blockNumber })
    : await evidence.getQualityCheck(recordId, { blockTag: receipt.blockNumber });
  if (String(recorded.batchId) !== batchId || recorded.sha256Digest.toLowerCase() !== digest.toLowerCase()) {
    throw new EvidenceChainError("EvidenceRegistry's stored record does not match the event.");
  }

  const hashBytes = Buffer.from(digest.slice(2), "hex");
  const [[saved]] = await database.execute(
    `SELECT document_bytes AS fileBytes FROM batch_evidence
     WHERE batch_id = ? AND document_hash = ?`, [batchId, hashBytes],
  );
  if (!saved?.fileBytes || !createHash("sha256").update(saved.fileBytes).digest().equals(hashBytes)) {
    throw new EvidenceChainError("The original file is missing or its stored bytes no longer match the registered digest.");
  }

  const txBytes = Buffer.from(receipt.hash.slice(2), "hex");
  const values = [batchId, hashBytes, kind, String(recordId), recordType,
    String(chainId), contractAddress, actor.toLowerCase(), txBytes, receipt.blockNumber, log.index];
  await database.execute(
    `INSERT IGNORE INTO batch_evidence_chain_registrations
      (batch_id, document_hash, record_kind, record_id, record_type, chain_id,
       contract_wallet, registered_by_wallet, tx_hash, block_number, log_index)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, values,
  );

  const [[confirmed]] = await database.execute(
    `SELECT batch_id AS batchId, document_hash AS digest, record_kind AS kind,
       record_id AS recordId, record_type AS recordType, chain_id AS chainId,
       contract_wallet AS contractAddress, registered_by_wallet AS registeredBy,
       tx_hash AS txHash, block_number AS blockNumber, log_index AS logIndex
     FROM batch_evidence_chain_registrations
     WHERE chain_id = ? AND contract_wallet = ? AND record_kind = ? AND record_id = ?`,
    [String(chainId), contractAddress, kind, String(recordId)],
  );
  if (!confirmed || confirmed.batchId !== batchId || confirmed.recordType !== recordType ||
      !confirmed.digest.equals(hashBytes) || !confirmed.txHash.equals(txBytes) ||
      confirmed.registeredBy.toLowerCase() !== actor.toLowerCase()) {
    throw new EvidenceChainError("A conflicting evidence registration exists. Check the database and deployment.");
  }
  return {
    lotCode, batchId, kind, recordId: String(recordId), recordType,
    dataHash: digest, txHash: receipt.hash, blockNumber: receipt.blockNumber,
    registeredBy: actor, status: "confirmed",
  };
}

export async function listConfirmedEvidence(database, evidence, chainId, lotCode) {
  const draft = await readRegistrationDraft(database, lotCode);
  if (draft.submission_status !== "confirmed" || !draft.on_chain_batch_id) {
    throw new EvidenceChainError("Confirm this batch before viewing registered evidence.");
  }
  const batchId = String(draft.on_chain_batch_id);
  const contractAddress = (await evidence.getAddress()).toLowerCase();
  const [rows] = await database.execute(
    `SELECT record_kind AS kind, record_id AS recordId, record_type AS recordType,
       LOWER(CONCAT('0x', HEX(document_hash))) AS dataHash,
       registered_by_wallet AS registeredBy,
       LOWER(CONCAT('0x', HEX(tx_hash))) AS txHash,
       CAST(block_number AS CHAR) AS blockNumber
     FROM batch_evidence_chain_registrations
     WHERE batch_id = ? AND chain_id = ? AND contract_wallet = ? ORDER BY id`,
    [batchId, String(chainId), contractAddress],
  );
  return { lotCode, batchId, records: rows };
}
