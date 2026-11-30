import { useEffect, useState } from "react";
import deployment from "../abi/deployment.json";

const demoLot = "CHK-2026-0003";
const accountNames = new Map(deployment.accounts.map(account => [account.address.toLowerCase(), account.name]));

export function rememberBatchLot(lotCode) {
  const url = new URL(window.location.href);
  url.searchParams.set("lot", lotCode);
  window.history.replaceState(window.history.state, "", url);
}

export default function BatchLookup({ showDemo, shipments = false }) {
  const [query, setQuery] = useState(demoLot);
  const [lookup, setLookup] = useState(null);
  const [result, setResult] = useState(null);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const lotCode = new URLSearchParams(window.location.search).get("lot") || demoLot;
      setQuery(lotCode);
      setLookup({ lotCode });
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (!lookup) return;
    const controller = new AbortController();
    async function loadBatch() {
      try {
        const url = `/api/batches/${encodeURIComponent(lookup.lotCode)}`;
        const response = await fetch(shipments ? `${url}/transfers` : url, {
          signal: controller.signal,
        });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error);
        if (!controller.signal.aborted) {
          rememberBatchLot(body.lotCode);
          setResult({ lookup, batch: body });
        }
      } catch (error) {
        if (!controller.signal.aborted) setResult({
          lookup,
          error: error.message || "Couldn't load the batch.",
        });
      }
    }
    loadBatch();
    return () => controller.abort();
  }, [lookup, shipments]);

  function submit(event) {
    event.preventDefault();
    const lotCode = query.trim().toUpperCase();
    if (lotCode) setLookup({ lotCode });
  }

  const current = lookup && result?.lookup === lookup ? result : null;
  const batch = current?.batch;
  const status = batch?.submissionStatus;

  return <section className="panel" aria-labelledby="batch-title">
    <div className="section-head">
      <div><h2 id="batch-title">{shipments ? "Saved custody transfers" : "Batch registry"}</h2><p>{shipments ? "Look up verified transfers by lot code." : "Look up a batch saved in MySQL."}</p></div>
      <button type="button" className="secondary" onClick={showDemo}>Browser demo</button>
    </div>
    <form className="batch-actions" onSubmit={submit}>
      <label>Lot code<input type="search" required maxLength={64} value={query} onChange={event => setQuery(event.target.value)} /></label>
      <button type="submit">{shipments ? "Look up transfers" : "Look up batch"}</button>
    </form>
    {!current && <p role="status" className="notice">Loading {lookup?.lotCode || query}…</p>}
    {current?.error && <p role="alert" className="notice error">{current.error}</p>}
    {batch && shipments && <ShipmentRows transfers={batch.transfers} />}
    {batch && !shipments && <div className="table-wrap">
      <table>
        <thead><tr><th>Lot code</th><th>On-chain batch ID</th><th>Product ID</th><th>Quantity</th><th>Submission status</th></tr></thead>
        <tbody><tr>
          <td className="lot">{batch.lotCode}</td>
          <td>{batch.onChainBatchId ?? "—"}</td>
          <td>{batch.productId}</td>
          <td>{batch.quantity} {batch.unit === "case" && batch.quantity !== "1" ? "cases" : batch.unit}</td>
          <td><span className={status === "confirmed" ? "pill received" : "pill"}>{status[0].toUpperCase() + status.slice(1)}</span></td>
        </tr></tbody>
      </table>
    </div>}
  </section>;
}

function ShipmentRows({ transfers }) {
  if (transfers.length === 0) return <p className="empty">No verified transfers for this lot.</p>;
  return <div className="table-wrap"><table>
    <thead><tr><th>Transfer</th><th>Route</th><th>Sent</th><th>Reported</th><th>Accepted</th><th>Expected delivery</th><th>Status</th></tr></thead>
    <tbody>{transfers.map(transfer => {
      const status = transfer.isOverdue ? "Overdue" : transfer.custodyStatus;
      const displayStatus = status === "InTransit" ? "In transit" : status;
      return <tr key={transfer.transferId}>
        <td>#{transfer.transferId}<details><summary>Transaction hashes</summary>
          <small>Dispatch <code>{transfer.dispatchTxHash}</code></small>
          {transfer.receiptTxHash && <small>Receipt <code>{transfer.receiptTxHash}</code></small>}
          {transfer.correctionTxHash && <small>Correction <code>{transfer.correctionTxHash}</code></small>}
        </details></td>
        <td>{accountNames.get(transfer.senderWallet.toLowerCase()) ?? transfer.senderWallet}
          <small>→ {accountNames.get(transfer.receiverWallet.toLowerCase()) ?? transfer.receiverWallet}</small></td>
        <td>{transfer.quantitySent} {transfer.unit}</td>
        <td>{transfer.quantityReported ?? "—"}</td>
        <td>{transfer.quantityAccepted ?? "—"}</td>
        <td>{new Date(Number(transfer.expectedBy) * 1000).toLocaleString()}</td>
        <td><span className={`pill ${status.toLowerCase()}`}>{displayStatus}</span></td>
      </tr>;
    })}</tbody>
  </table></div>;
}
