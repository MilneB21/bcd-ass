import { readDispatchBatch } from "./batch-transfers.mjs";

export async function readBatchTransfers(database, provider, ledger, chainId, lotCode) {
  const batch = await readDispatchBatch(database, provider, chainId, lotCode);
  const batchId = batch.on_chain_batch_id;
  const ledgerWallet = (await ledger.getAddress()).toLowerCase();
  const [transfers] = await database.execute(
    `SELECT transfer_id AS transferId, receiver_wallet AS receiverWallet,
              sender_wallet AS senderWallet, quantity_sent AS quantitySent,
              quantity_reported AS quantityReported, quantity_accepted AS quantityAccepted,
              quantity_written_off AS quantityWrittenOff, unit, custody_status AS custodyStatus,
              CAST(expected_by AS CHAR) AS expectedBy,
              LOWER(CONCAT('0x', HEX(dispatch_tx_hash))) AS dispatchTxHash,
              LOWER(CONCAT('0x', HEX(receipt_tx_hash))) AS receiptTxHash,
              LOWER(CONCAT('0x', HEX(correction_tx_hash))) AS correctionTxHash
       FROM batch_transfers
       WHERE batch_id = ? AND chain_id = ? AND ledger_wallet = ?
       ORDER BY dispatch_block_number, dispatch_log_index`,
    [batchId, String(chainId), ledgerWallet],
  );
  await Promise.all(transfers.map(async (transfer) => {
    transfer.isOverdue = transfer.custodyStatus === "InTransit" && await ledger.isOverdue(transfer.transferId);
  }));
  return { lotCode, batchId, transfers };
}

export async function readBatchTrace(database, provider, ledger, chainId, lotCode) {
  const { batchId, transfers } = await readBatchTransfers(database, provider, ledger, chainId, lotCode);
  const recipientWallets = await ledger.getBatchRecipients(batchId);

  const restaurants = new Map(recipientWallets.map((wallet) => [
    wallet.toLowerCase(), { wallet, transfers: [] },
  ]));
  for (const transfer of transfers) {
    restaurants.get(transfer.receiverWallet.toLowerCase())?.transfers.push(transfer);
  }
  return { lotCode, batchId, restaurants: [...restaurants.values()] };
}
