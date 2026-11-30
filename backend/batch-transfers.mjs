import { readRegistrationDraft } from "./batch-registration.mjs";

class BatchTransferError extends Error { name = "BatchTransferError"; }

export async function readDispatchBatch(database, provider, chainId, lotCode) {
  const batch = await readRegistrationDraft(database, lotCode);
  if (batch.submission_status !== "confirmed" || batch.registration_chain_id !== String(chainId)) {
    throw new BatchTransferError("Confirm the batch registration on this Hardhat chain before recording transfers.");
  }
  if ((await provider.getNetwork()).chainId !== BigInt(chainId)) {
    throw new BatchTransferError("Hardhat is on a different chain ID from the deployment export.");
  }

  const txHash = `0x${batch.registration_tx_hash.toString("hex")}`;
  const registration = await provider.getTransactionReceipt(txHash);
  if (registration?.status !== 1
      || registration.blockHash.slice(2) !== batch.registration_block_hash.toString("hex")) {
    throw new BatchTransferError("The saved batch registration is missing from this Hardhat node.");
  }
  return batch;
}

export async function confirmTransfer(database, provider, ledger, chainId, lotCode, txHash) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
    throw new BatchTransferError("Provide the 0x-prefixed dispatch transaction hash.");
  }
  const batch = await readDispatchBatch(database, provider, chainId, lotCode);
  const receipt = await provider.getTransactionReceipt(txHash);
  if (receipt?.status !== 1) {
    throw new BatchTransferError("The dispatch transaction is missing, pending, or reverted.");
  }

  const ledgerWallet = (await ledger.getAddress()).toLowerCase();
  const topic = ledger.interface.getEvent("TransferCreated").topicHash;
  const log = receipt.logs.find((entry) =>
    entry.address.toLowerCase() === ledgerWallet && entry.topics[0] === topic,
  );
  const event = log && ledger.interface.parseLog(log)?.args;
  if (!event || receipt.to?.toLowerCase() !== ledgerWallet
      || event.batchId.toString() !== batch.on_chain_batch_id
      || event.from.toLowerCase() !== receipt.from.toLowerCase()) {
    throw new BatchTransferError("The receipt does not contain a matching TransferCreated event for this batch.");
  }

  const transferId = event.transferId.toString();
  const identity = [String(chainId), ledgerWallet, transferId];
  const hashBytes = Buffer.from(receipt.hash.slice(2), "hex");
  const blockHashBytes = Buffer.from(receipt.blockHash.slice(2), "hex");
  let custodyStatus = "InTransit";

  try {
    await database.execute(
      `INSERT INTO batch_transfers (
         chain_id, ledger_wallet, transfer_id, batch_id, sender_wallet, receiver_wallet,
         transporter_wallet, quantity_sent, unit, expected_by, document_hash,
         dispatch_tx_hash, dispatch_block_number, dispatch_block_hash, dispatch_log_index
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [...identity, batch.on_chain_batch_id, event.from, event.to, event.transporter,
        event.quantity.toString(), batch.record.unit, event.expectedBy.toString(),
        Buffer.from(event.docHash.slice(2), "hex"),
        hashBytes, receipt.blockNumber, blockHashBytes, log.index],
    );
  } catch (error) {
    if (error.code !== "ER_DUP_ENTRY") throw error;
    const [[saved]] = await database.execute(
      `SELECT dispatch_tx_hash, dispatch_block_hash, dispatch_log_index, custody_status
       FROM batch_transfers WHERE chain_id = ? AND ledger_wallet = ? AND transfer_id = ?`,
      identity,
    );
    if (!saved?.dispatch_tx_hash.equals(hashBytes) || !saved.dispatch_block_hash.equals(blockHashBytes)
        || saved.dispatch_log_index !== log.index) {
      throw new BatchTransferError("A different dispatch receipt already exists for this transfer.");
    }
    custodyStatus = saved.custody_status;
  }

  return {
    lotCode,
    batchId: batch.on_chain_batch_id,
    transferId,
    senderWallet: event.from,
    receiverWallet: event.to,
    quantitySent: event.quantity.toString(),
    unit: batch.record.unit,
    expectedBy: event.expectedBy.toString(),
    custodyStatus,
    txHash: receipt.hash,
    blockNumber: receipt.blockNumber,
  };
}

export async function readSavedTransfer(database, provider, ledger, chainId, lotCode, transferId) {
  if (!/^[1-9][0-9]{0,77}$/.test(transferId)) {
    throw new BatchTransferError("Provide the positive transfer ID returned by dispatch.");
  }
  const batch = await readDispatchBatch(database, provider, chainId, lotCode);
  const ledgerWallet = (await ledger.getAddress()).toLowerCase();
  const identity = [String(chainId), ledgerWallet, transferId, batch.on_chain_batch_id];
  const [[transfer]] = await database.execute(
    `SELECT sender_wallet, receiver_wallet, quantity_sent, quantity_reported, unit, custody_status, dispatch_tx_hash,
            dispatch_block_hash, receipt_tx_hash, receipt_block_hash, receipt_log_index
     FROM batch_transfers WHERE chain_id = ? AND ledger_wallet = ? AND transfer_id = ? AND batch_id = ?`,
    identity,
  );
  if (!transfer) throw new BatchTransferError("Verify the dispatch for this batch and transfer first.");

  const dispatch = await provider.getTransactionReceipt(`0x${transfer.dispatch_tx_hash.toString("hex")}`);
  if (dispatch?.status !== 1 || dispatch.blockHash.slice(2) !== transfer.dispatch_block_hash.toString("hex")) {
    throw new BatchTransferError("The saved dispatch receipt is missing from this Hardhat node.");
  }
  return { transfer, ledgerWallet, identity, batchId: batch.on_chain_batch_id };
}

export async function confirmDelivery(database, provider, ledger, chainId, lotCode, transferId, txHash) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
    throw new BatchTransferError("Provide the 0x-prefixed delivery transaction hash.");
  }
  const saved = await readSavedTransfer(database, provider, ledger, chainId, lotCode, transferId);
  const receipt = await provider.getTransactionReceipt(txHash);
  if (receipt?.status !== 1) {
    throw new BatchTransferError("The delivery transaction is missing, pending, or reverted.");
  }

  const topics = ["ReceiptConfirmed", "ReceiptDisputed"].map((name) => ledger.interface.getEvent(name).topicHash);
  const log = receipt.logs.find((entry) =>
    entry.address.toLowerCase() === saved.ledgerWallet && topics.includes(entry.topics[0]),
  );
  const decoded = log && ledger.interface.parseLog(log);
  const event = decoded?.args;
  const disputed = decoded?.name === "ReceiptDisputed";
  const sent = disputed ? event.quantitySent : event?.quantity;
  if (!event || receipt.to?.toLowerCase() !== saved.ledgerWallet
      || event.transferId.toString() !== transferId || event.batchId.toString() !== saved.batchId
      || sent.toString() !== saved.transfer.quantity_sent
      || event.receiver.toLowerCase() !== saved.transfer.receiver_wallet.toLowerCase()
      || event.receiver.toLowerCase() !== receipt.from.toLowerCase()
      || (disputed && event.quantityReported >= sent)) {
    throw new BatchTransferError("The transaction does not contain a matching receipt signed by this transfer's receiver.");
  }

  let custodyStatus = disputed ? "Disputed" : "Received";
  const quantityReported = (disputed ? event.quantityReported : sent).toString();
  let quantityAccepted = disputed ? null : quantityReported;
  const txBytes = Buffer.from(receipt.hash.slice(2), "hex");
  const blockBytes = Buffer.from(receipt.blockHash.slice(2), "hex");
  const [update] = await database.execute(
    `UPDATE batch_transfers
     SET custody_status = ?, quantity_reported = ?, quantity_accepted = ?,
         receipt_tx_hash = ?, receipt_block_number = ?, receipt_block_hash = ?, receipt_log_index = ?
     WHERE chain_id = ? AND ledger_wallet = ? AND transfer_id = ? AND batch_id = ?
       AND custody_status = 'InTransit'`,
    [custodyStatus, quantityReported, quantityAccepted, txBytes,
      receipt.blockNumber, blockBytes, log.index, ...saved.identity],
  );
  if (update.affectedRows === 0) {
    const [[previous]] = await database.execute(
      `SELECT custody_status, quantity_accepted, receipt_tx_hash, receipt_block_hash, receipt_log_index
       FROM batch_transfers WHERE chain_id = ? AND ledger_wallet = ? AND transfer_id = ? AND batch_id = ?`,
      saved.identity,
    );
    const resolved = disputed && previous?.custody_status === "Resolved";
    if ((!resolved && previous?.custody_status !== custodyStatus) || !previous.receipt_tx_hash?.equals(txBytes)
        || !previous.receipt_block_hash?.equals(blockBytes) || previous.receipt_log_index !== log.index) {
      throw new BatchTransferError("This transfer already has a different receipt or status.");
    }
    custodyStatus = previous.custody_status;
    quantityAccepted = previous.quantity_accepted;
  }

  return {
    lotCode,
    batchId: saved.batchId,
    transferId,
    receiverWallet: event.receiver,
    quantitySent: saved.transfer.quantity_sent,
    quantityReported,
    quantityAccepted,
    unit: saved.transfer.unit,
    custodyStatus,
    txHash: receipt.hash,
    blockNumber: receipt.blockNumber,
  };
}

export async function readSavedCorrection(database, identity) {
  const [[row]] = await database.execute(
    `SELECT custody_status, correction_tx_hash, correction_block_hash, correction_log_index
     FROM batch_transfers WHERE chain_id = ? AND ledger_wallet = ? AND transfer_id = ? AND batch_id = ?`,
    identity,
  );
  return row;
}

export async function confirmCorrection(database, provider, ledger, chainId, lotCode, transferId, txHash) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
    throw new BatchTransferError("Provide the 0x-prefixed correction transaction hash.");
  }
  const saved = await readSavedTransfer(database, provider, ledger, chainId, lotCode, transferId);
  const receipt = await provider.getTransactionReceipt(txHash);
  if (receipt?.status !== 1) {
    throw new BatchTransferError("The correction transaction is missing, pending, or reverted.");
  }

  const topic = ledger.interface.getEvent("CorrectionRecorded").topicHash;
  const log = receipt.logs.find((entry) =>
    entry.address.toLowerCase() === saved.ledgerWallet && entry.topics[0] === topic,
  );
  const event = log && ledger.interface.parseLog(log)?.args;
  if (!event || !saved.transfer.receipt_tx_hash || receipt.to?.toLowerCase() !== saved.ledgerWallet
      || event.transferId.toString() !== transferId || event.batchId.toString() !== saved.batchId
      || event.recordedBy.toLowerCase() !== receipt.from.toLowerCase()
      || event.acceptedQuantity + event.writtenOffQuantity !== BigInt(saved.transfer.quantity_sent)) {
    throw new BatchTransferError("The transaction does not contain a matching correction for this transfer.");
  }
  const disputeHash = `0x${saved.transfer.receipt_tx_hash.toString("hex")}`;
  const dispute = await provider.getTransactionReceipt(disputeHash);
  if (dispute?.status !== 1 || dispute.blockHash.slice(2) !== saved.transfer.receipt_block_hash.toString("hex")) {
    throw new BatchTransferError("The saved disputed receipt is missing from this Hardhat node.");
  }

  const quantityAccepted = event.acceptedQuantity.toString();
  const quantityWrittenOff = event.writtenOffQuantity.toString();
  const txBytes = Buffer.from(receipt.hash.slice(2), "hex");
  const blockBytes = Buffer.from(receipt.blockHash.slice(2), "hex");
  const [update] = await database.execute(
    `UPDATE batch_transfers
     SET custody_status = 'Resolved', quantity_accepted = ?, quantity_written_off = ?,
         correction_tx_hash = ?, correction_block_number = ?, correction_block_hash = ?,
         correction_log_index = ?, correction_wallet = ?, correction_reason = ?
     WHERE chain_id = ? AND ledger_wallet = ? AND transfer_id = ? AND batch_id = ?
       AND custody_status = 'Disputed'`,
    [quantityAccepted, quantityWrittenOff, txBytes, receipt.blockNumber, blockBytes,
      log.index, event.recordedBy, event.reason, ...saved.identity],
  );
  if (update.affectedRows === 0) {
    const previous = await readSavedCorrection(database, saved.identity);
    if (previous?.custody_status !== "Resolved" || !previous.correction_tx_hash?.equals(txBytes)
        || !previous.correction_block_hash?.equals(blockBytes) || previous.correction_log_index !== log.index) {
      throw new BatchTransferError("Save the disputed receipt first, or use the original correction transaction.");
    }
  }

  return {
    lotCode, batchId: saved.batchId, transferId,
    quantitySent: saved.transfer.quantity_sent, quantityReported: saved.transfer.quantity_reported,
    quantityAccepted, quantityWrittenOff, unit: saved.transfer.unit,
    custodyStatus: "Resolved", txHash: receipt.hash, blockNumber: receipt.blockNumber,
  };
}
