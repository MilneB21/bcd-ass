import { createHash } from "node:crypto";

export class BatchRegistrationError extends Error {}

export async function readRegistrationDraft(database, lotCode) {
  const [[draft]] = await database.execute(
    `SELECT record_bytes, data_hash, submission_status, on_chain_batch_id,
            CAST(registration_chain_id AS CHAR) AS registration_chain_id,
            registration_tx_hash,
            CAST(registration_block_number AS CHAR) AS registration_block_number,
            registration_block_hash, registration_log_index, supplier_wallet
     FROM batch_drafts WHERE lot_code = ?`,
    [lotCode],
  );
  if (!draft?.record_bytes || !draft.data_hash) {
    throw new BatchRegistrationError("This lot needs a hashed draft before it can be registered.");
  }

  const digest = createHash("sha256").update(draft.record_bytes).digest();
  if (!digest.equals(draft.data_hash)) {
    throw new Error("The stored batch record and SHA-256 digest do not match.");
  }

  const record = JSON.parse(draft.record_bytes.toString("utf8"));
  if (record.lotCode !== lotCode) {
    throw new Error("Use the exact lot code saved in the draft.");
  }
  return { ...draft, record, dataHash: `0x${digest.toString("hex")}` };
}

export async function confirmBatchRegistration(database, provider, registry, chainId, lotCode, txHash) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
    throw new BatchRegistrationError("Provide the 0x-prefixed registration transaction hash.");
  }
  const draft = await readRegistrationDraft(database, lotCode);
  if ((await provider.getNetwork()).chainId !== BigInt(chainId)) {
    throw new Error("Hardhat is on a different chain ID from the deployment export.");
  }

  const receipt = await provider.getTransactionReceipt(txHash);
  if (receipt?.status !== 1) {
    throw new BatchRegistrationError("The transaction is missing, pending, or reverted.");
  }

  const address = (await registry.getAddress()).toLowerCase();
  const topic = registry.interface.getEvent("BatchRegistered").topicHash;
  const log = receipt.logs.find((entry) =>
    entry.address.toLowerCase() === address && entry.topics[0] === topic,
  );
  const event = log && registry.interface.parseLog(log)?.args;
  if (!event || receipt.to?.toLowerCase() !== address || event.lotCode !== lotCode
      || event.dataHash !== draft.dataHash
      || event.productId.toString() !== draft.record.productId
      || event.quantity.toString() !== draft.record.quantity
      || event.supplier.toLowerCase() !== receipt.from.toLowerCase()) {
    throw new BatchRegistrationError("The receipt does not match this draft and BatchRegistry deployment.");
  }

  const blockTag = receipt.blockNumber;
  const [registered, product] = await Promise.all([
    registry.getBatch(event.batchId, { blockTag }),
    registry.getProduct(event.productId, { blockTag }),
  ]);
  if (product.unit !== draft.record.unit) {
    throw new BatchRegistrationError("The draft's unit does not match the product registered on Hardhat.");
  }
  if (registered.productionDate !== BigInt(draft.record.productionDate)
      || registered.expiryDate !== BigInt(draft.record.expiryDate)) {
    throw new BatchRegistrationError("The registered batch dates do not match the stored draft.");
  }

  const batchId = event.batchId.toString();
  const hashBytes = Buffer.from(receipt.hash.slice(2), "hex");
  const blockHashBytes = Buffer.from(receipt.blockHash.slice(2), "hex");
  const [update] = await database.execute(
    `UPDATE batch_drafts
     SET on_chain_batch_id = ?, submission_status = 'confirmed',
         registration_chain_id = ?, registration_tx_hash = ?, registration_block_number = ?,
         registration_block_hash = ?, registration_log_index = ?, supplier_wallet = ?
     WHERE lot_code = ? AND submission_status = 'pending' AND data_hash = ? AND record_bytes = ?`,
    [batchId, String(chainId), hashBytes, receipt.blockNumber, blockHashBytes,
      log.index, event.supplier, lotCode, draft.data_hash, draft.record_bytes],
  );

  if (update.affectedRows === 0) {
    const saved = await readRegistrationDraft(database, lotCode);
    if (saved.submission_status !== "confirmed" || saved.on_chain_batch_id !== batchId
        || saved.registration_chain_id !== String(chainId)
        || !saved.registration_tx_hash?.equals(hashBytes)
        || !saved.registration_block_hash?.equals(blockHashBytes)
        || saved.registration_log_index !== log.index || saved.dataHash !== draft.dataHash) {
      throw new BatchRegistrationError("The draft is no longer pending and this receipt was not previously saved for it.");
    }
  }

  return {
    lotCode,
    onChainBatchId: batchId,
    submissionStatus: "confirmed",
    txHash: receipt.hash,
    blockNumber: receipt.blockNumber,
    logIndex: log.index,
    supplierWallet: event.supplier,
  };
}
