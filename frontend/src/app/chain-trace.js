import deployment from "../abi/deployment.json";
import { getTransferAction } from "./transfer-action.mjs";

const stages = ["Awaiting pickup", "Picked up", "On the way", "Arrived"];
const statuses = ["In transit", "Received", "Disputed", "Resolved"];
const roles = new Map(deployment.accounts.map(account => [account.address.toLowerCase(), account.name]));

function organisation(address) {
  return roles.get(address.toLowerCase()) ?? address;
}

export async function readTrace(registry, ledger, lotCode) {
  const id = await registry.getBatchIdByLotCode(lotCode);
  if (id === 0n) throw new Error("No on-chain batch matches this lot. The shared demo lot must be registered on your local deployment first.");
  const batch = await registry.getBatch(id);
  const [product, recipients, ids, dispatches, receipts, disputes, corrections] = await Promise.all([
    registry.getProduct(batch.productId),
    ledger.getBatchRecipients(id),
    ledger.getBatchTransfers(id),
    ledger.queryFilter(ledger.filters.TransferCreated(null, id)),
    ledger.queryFilter(ledger.filters.ReceiptConfirmed(null, id)),
    ledger.queryFilter(ledger.filters.ReceiptDisputed(null, id)),
    ledger.queryFilter(ledger.filters.CorrectionRecorded(null, id)),
  ]);
  const hashes = logs => new Map(logs.map(log => [log.args.transferId, log.transactionHash]));
  const dispatchHashes = hashes(dispatches);
  const receiptHashes = hashes([...receipts, ...disputes]);
  const correctionHashes = hashes(corrections);
  const transfers = await Promise.all(ids.map(async transferId => {
    const transfer = await ledger.getTransfer(transferId);
    const overdue = transfer.status === 0n && await ledger.isOverdue(transferId);
    return {
      id: String(transferId),
      contractTransfer: transfer,
      from: organisation(transfer.from),
      to: organisation(transfer.to),
      sent: String(transfer.quantitySent),
      reported: transfer.status === 0n ? "—" : String(transfer.quantityReported),
      accepted: transfer.status === 0n || transfer.status === 2n ? "—" : String(transfer.quantityAccepted),
      expectedBy: new Date(Number(transfer.expectedBy) * 1000).toLocaleString(),
      stage: transfer.transporter === "0x0000000000000000000000000000000000000000" ? null : stages[Number(transfer.shipmentStage)],
      status: overdue ? "Overdue" : statuses[Number(transfer.status)],
      dispatchHash: dispatchHashes.get(transferId),
      receiptHash: receiptHashes.get(transferId),
      correctionHash: correctionHashes.get(transferId),
    };
  }));
  return {
    id: String(id), lot: batch.lotCode, product: product.name,
    quantity: String(batch.quantity), unit: product.unit,
    restaurants: recipients.map(organisation), transfers,
  };
}

export function TraceResults({ trace, session, onTransferAction, actionsDisabled }) {
  return <div className="history">
    <h3>{trace.lot} · Batch #{trace.id}</h3>
    <p>{trace.product} · {trace.quantity} {trace.unit}</p>
    <p><strong>Restaurant destinations</strong></p>
    {trace.restaurants.length ? <ul>{trace.restaurants.map(name => <li key={name}>{name}</li>)}</ul> : <p>No restaurant dispatches yet.</p>}
    <p><strong>Custody transfers</strong></p>
    {!trace.transfers.length ? <p>No transfers recorded on this chain.</p> :
      <div className="table-wrap"><table>
        <thead><tr><th>Transfer</th><th>Route</th><th>Sent / reported / accepted</th><th>Expected delivery</th><th>Status</th><th>Action</th></tr></thead>
        <tbody>{trace.transfers.map(transfer => {
          const action = getTransferAction(session, transfer.contractTransfer);
          return <tr key={transfer.id}>
          <td>#{transfer.id}<details><summary>Transaction hashes</summary>
            {transfer.dispatchHash && <small>Dispatch <code>{transfer.dispatchHash}</code></small>}
            {transfer.receiptHash && <small>Receipt <code>{transfer.receiptHash}</code></small>}
            {transfer.correctionHash && <small>Correction <code>{transfer.correctionHash}</code></small>}
          </details></td>
          <td>{transfer.from}<small>→ {transfer.to}</small></td>
          <td>{transfer.sent} / {transfer.reported} / {transfer.accepted}</td>
          <td>{transfer.expectedBy}</td>
          <td><span className={"pill " + transfer.status.toLowerCase().replaceAll(" ", "-")}>{transfer.status}</span>{transfer.stage && <small>{transfer.stage}</small>}</td>
          <td>{action && <button type="button" className="secondary" disabled={actionsDisabled} onClick={() => onTransferAction(action, transfer)}>{action}</button>}</td>
        </tr>;
        })}</tbody>
      </table></div>}
  </div>;
}
