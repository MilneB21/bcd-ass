import deployment from "../abi/deployment.json";
import { canReportException, getTransferAction } from "./transfer-action.mjs";

const stages = ["Awaiting pickup", "Picked up", "On the way", "Arrived"];
const statuses = ["In transit", "Received", "Disputed", "Resolved"];
const exceptionTypes = ["Delayed", "Missing", "Damaged", "Temperature breach", "Other"];
const roles = new Map(deployment.accounts.map(account => [account.address.toLowerCase(), account.name]));

function organisation(address) {
  return roles.get(address.toLowerCase()) ?? address;
}

export async function readTrace(registry, ledger, lotCode) {
  const id = await registry.getBatchIdByLotCode(lotCode);
  if (id === 0n) throw new Error("No on-chain batch matches this lot. The shared demo lot must be registered on your local deployment first.");
  const batch = await registry.getBatch(id);
  const [product, recipients, ids, dispatches, receipts, disputes, corrections, exceptionLogs] = await Promise.all([
    registry.getProduct(batch.productId),
    ledger.getBatchRecipients(id),
    ledger.getBatchTransfers(id),
    ledger.queryFilter(ledger.filters.TransferCreated(null, id)),
    ledger.queryFilter(ledger.filters.ReceiptConfirmed(null, id)),
    ledger.queryFilter(ledger.filters.ReceiptDisputed(null, id)),
    ledger.queryFilter(ledger.filters.CorrectionRecorded(null, id)),
    ledger.queryFilter(ledger.filters.ExceptionFlagged(null, id)),
  ]);
  const hashes = logs => new Map(logs.map(log => [log.args.transferId, log.transactionHash]));
  const dispatchHashes = hashes(dispatches);
  const receiptHashes = hashes([...receipts, ...disputes]);
  const correctionHashes = hashes(corrections);
  const transfers = await Promise.all(ids.map(async transferId => {
    const transfer = await ledger.getTransfer(transferId);
    const [overdue, exceptions] = await Promise.all([
      transfer.status === 0n && ledger.isOverdue(transferId),
      transfer.exceptionCount > 0n ? ledger.getExceptions(transferId) : [],
    ]);
    const logs = exceptionLogs.filter(log => log.args.transferId === transferId);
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
      overdue,
      exceptions: exceptions.map((item, index) => ({
        type: exceptionTypes[Number(item.exceptionType)],
        reason: item.reason,
        reporter: organisation(item.reportedBy),
        at: new Date(Number(item.reportedAt) * 1000).toLocaleString(),
        hash: logs[index]?.transactionHash,
      })),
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

export function TraceResults({ trace, session, availableActions, onTransferAction, onDispatch, actionsDisabled }) {
  return <div className="history" id="lot-history">
    <div className="section-head"><h3>{trace.lot} · Batch #{trace.id}</h3>
      {onDispatch && <button type="button" className="secondary" disabled={actionsDisabled} onClick={() => onDispatch(trace.id)}>Dispatch this lot</button>}
    </div>
    <p>{trace.product} · {trace.quantity} {trace.unit}</p>
    <p><strong>Restaurant destinations</strong></p>
    {trace.restaurants.length ? <ul>{trace.restaurants.map(name => <li key={name}>{name}</li>)}</ul> : <p>No restaurant dispatches yet.</p>}
    <p><strong>Custody transfers</strong></p>
    {!trace.transfers.length ? <p>No transfers recorded on this chain.</p> :
      <div className="table-wrap"><table>
        <thead><tr><th>Transfer</th><th>Route</th><th>Sent / reported / accepted</th><th>Expected delivery</th><th>Status</th><th>Action</th></tr></thead>
        <tbody>{trace.transfers.map(transfer => {
          const action = getTransferAction(session, transfer.contractTransfer);
          const canReport = availableActions.includes("Report exception") && canReportException(session, transfer.contractTransfer, transfer.overdue);
          return <tr key={transfer.id} id={`transfer-${transfer.id}`} tabIndex={-1}>
          <td>#{transfer.id}<details><summary>Transaction hashes</summary>
            {transfer.dispatchHash && <small>Dispatch <code>{transfer.dispatchHash}</code></small>}
            {transfer.receiptHash && <small>Receipt <code>{transfer.receiptHash}</code></small>}
            {transfer.correctionHash && <small>Correction <code>{transfer.correctionHash}</code></small>}
          </details>
          {transfer.exceptions.length > 0 && <details><summary>Exceptions ({transfer.exceptions.length})</summary>
            {transfer.exceptions.map((exception, index) => <div key={index}>
              <small><strong>{exception.type}</strong> · {exception.reason}</small>
              <small>{exception.reporter} · {exception.at}</small>
              {exception.hash && <small className="wrap"><code>{exception.hash}</code></small>}
            </div>)}
          </details>}</td>
          <td>{transfer.from}<small>→ {transfer.to}</small></td>
          <td>{transfer.sent} / {transfer.reported} / {transfer.accepted}</td>
          <td>{transfer.expectedBy}</td>
          <td><span className={"pill " + transfer.status.toLowerCase().replaceAll(" ", "-")}>{transfer.status}</span>{transfer.stage && <small>{transfer.stage}</small>}</td>
          <td><div className="transfer-actions">
            {action && availableActions.includes(action) && <button type="button" className="secondary" disabled={actionsDisabled} onClick={() => onTransferAction(action, transfer)}>{action}</button>}
            {canReport && <button type="button" className="secondary" disabled={actionsDisabled} onClick={() => onTransferAction("Report exception", transfer)}>Report exception</button>}
          </div></td>
        </tr>;
        })}</tbody>
      </table></div>}
  </div>;
}
