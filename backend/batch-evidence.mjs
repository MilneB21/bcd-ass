import { createHash } from "node:crypto";
import { readRegistrationDraft } from "./batch-registration.mjs";

class BatchEvidenceError extends Error { name = "BatchEvidenceError"; }

export const maxEvidenceBytes = 16_777_215;

export async function storeBatchEvidence(database, lotCode, documentName, bytes) {
  if (!documentName || documentName.length > 255) {
    throw new BatchEvidenceError("Use a filename of up to 255 characters.");
  }
  const batchId = await confirmedBatchId(database, lotCode);
  const digest = hashEvidence(bytes);
  await database.execute(
    `INSERT INTO batch_evidence (batch_id, document_hash, document_name, document_bytes)
     VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE document_name = batch_evidence.document_name`,
    [batchId, digest, documentName, bytes],
  );
  const [[stored]] = await database.execute(
    `SELECT document_name AS documentName, OCTET_LENGTH(document_bytes) AS sizeBytes
     FROM batch_evidence WHERE batch_id = ? AND document_hash = ?`,
    [batchId, digest],
  );
  return { lotCode, batchId, ...stored, dataHash: hexDigest(digest) };
}

export async function verifyBatchEvidence(database, lotCode, dataHash, bytes) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(dataHash)) {
    throw new BatchEvidenceError("Provide the 0x-prefixed SHA-256 digest returned by store-evidence.");
  }
  const batchId = await confirmedBatchId(database, lotCode);
  const expected = Buffer.from(dataHash.slice(2), "hex");
  const [[stored]] = await database.execute(
    `SELECT document_bytes FROM batch_evidence WHERE batch_id = ? AND document_hash = ?`,
    [batchId, expected],
  );
  if (!stored) throw new BatchEvidenceError("No evidence with that digest is saved for this batch.");

  const candidate = hashEvidence(bytes);
  const storedEvidenceIntact = hashEvidence(stored.document_bytes).equals(expected);
  return {
    lotCode,
    batchId,
    expectedHash: hexDigest(expected),
    actualHash: hexDigest(candidate),
    storedEvidenceIntact,
    matches: storedEvidenceIntact && candidate.equals(expected),
  };
}

async function confirmedBatchId(database, lotCode) {
  const batch = await readRegistrationDraft(database, lotCode);
  if (batch.submission_status !== "confirmed" || !batch.on_chain_batch_id) {
    throw new BatchEvidenceError("Confirm the batch registration before attaching evidence.");
  }
  return batch.on_chain_batch_id;
}

function hashEvidence(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length > maxEvidenceBytes) {
    throw new BatchEvidenceError("Evidence must be a file smaller than 16 MiB.");
  }
  return createHash("sha256").update(bytes).digest();
}

function hexDigest(digest) {
  return `0x${digest.toString("hex")}`;
}
