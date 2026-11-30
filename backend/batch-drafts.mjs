import { createHash } from "node:crypto";

const maxUnsignedBigInt = 18446744073709551615n;

export class BatchDraftInputError extends Error {}

export async function readBatchDraft(database, lotCode) {
  const [rows] = await database.execute(
    `SELECT lot_code AS lotCode,
            on_chain_batch_id AS onChainBatchId,
            CAST(product_id AS CHAR) AS productId,
            CAST(quantity AS CHAR) AS quantity,
            unit,
            submission_status AS submissionStatus
     FROM batch_drafts
     WHERE lot_code = ?`,
    [lotCode],
  );

  return rows[0] ?? null;
}

export async function createBatchDraft(database, registry, input) {
  const { lotCode, productId, quantity, productionDate, expiryDate } = input;

  if (typeof lotCode !== "string" || !/^[A-Z0-9]+-[0-9]{4}-[0-9]{4}$/.test(lotCode) || lotCode.length > 64) {
    throw new BatchDraftInputError("Use a lot code like CHK-2026-0003.");
  }

  for (const [field, value] of Object.entries({ productId, quantity })) {
    if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/.test(value) || BigInt(value) > maxUnsignedBigInt) {
      throw new BatchDraftInputError(`${field} must be a positive whole number in MySQL's unsigned BIGINT range.`);
    }
  }

  const now = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(productionDate) || !Number.isSafeInteger(expiryDate)
      || productionDate <= 0 || productionDate > now || expiryDate <= productionDate) {
    throw new BatchDraftInputError("Provide valid production and expiry dates as Unix seconds.");
  }

  const { unit } = await registry.getProduct(productId);
  if (!unit.trim() || unit.length > 16) {
    throw new Error("The registered product unit must fit in the database's 16-character unit field.");
  }

  const record = { lotCode, productId, quantity, unit, productionDate, expiryDate };
  const recordBytes = Buffer.from(JSON.stringify(record), "utf8");
  const hash = createHash("sha256").update(recordBytes).digest();

  await database.execute(
    `INSERT INTO batch_drafts (lot_code, product_id, quantity, unit, record_bytes, data_hash)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [lotCode, productId, quantity, unit, recordBytes, hash],
  );

  return {
    ...record,
    onChainBatchId: null,
    submissionStatus: "pending",
    dataHash: `0x${hash.toString("hex")}`,
  };
}
