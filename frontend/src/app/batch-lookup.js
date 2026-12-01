import { createPortal } from "react-dom";
import { useEffect, useState } from "react";
import deployment from "../abi/deployment.json";

const historyKey = "fieldlog-recent-batch-lots-v1";

function readRecentLots() {
  try {
    const saved = JSON.parse(localStorage.getItem(historyKey) || "[]");
    return Array.isArray(saved) ? saved.filter(code => typeof code === "string" && /^[A-Z0-9]+-[0-9]{4}-[0-9]{4}$/.test(code)).slice(0, 8) : [];
  } catch {
    return [];
  }
}

const demoLot = "CHK-2026-0003";
const accountNames = new Map(deployment.accounts.map(account => [account.address.toLowerCase(), account.name]));

export function rememberBatchLot(lotCode) {
  const url = new URL(window.location.href);
  url.searchParams.set("lot", lotCode);
  window.history.replaceState(window.history.state, "", url);
}

export default function BatchLookup({ searchHost, showDemo, shipments = false, children }) {
  const [query, setQuery] = useState(demoLot);
  const [lookup, setLookup] = useState(null);
  const [recentLots, setRecentLots] = useState([]);
  const [result, setResult] = useState(null);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const lotCode = new URLSearchParams(window.location.search).get("lot") || demoLot;
      setRecentLots(readRecentLots());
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
          if (!shipments) {
            const updated = [body.lotCode, ...readRecentLots().filter(code => code !== body.lotCode)].slice(0, 8);
            setRecentLots(updated);
            try { localStorage.setItem(historyKey, JSON.stringify(updated)); } catch { /* Storage can be unavailable. */ }
          }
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
    if (lotCode) selectLot(lotCode);
  }

  function selectLot(lotCode) {
    setQuery(lotCode);
    setLookup({ lotCode });
  }

  const current = lookup && result?.lookup === lookup ? result : null;
  const batch = current?.batch;
  const status = batch?.submissionStatus;

  return <div className={shipments ? undefined : "batch-workspace"}>
    {!shipments && <aside className="recent-lots" aria-labelledby="recent-lots-title">
      <h2 id="recent-lots-title">Recent batches</h2>
      <p>Looked up on this device</p>
      {recentLots.length ? <ul>{recentLots.map(code => <li key={code}>
        <button type="button" className="secondary" aria-current={lookup?.lotCode === code ? "true" : undefined} onClick={() => selectLot(code)}>{code}</button>
      </li>)}</ul> : <p className="recent-empty">Successful lookups will appear here.</p>}
    </aside>}
    <div className="batch-detail">
    {batch && <MetricCards batch={batch} shipments={shipments}/>}
    <section className="panel" aria-labelledby="batch-title">
    <div className="section-head">
      <div><h2 id="batch-title">{shipments ? "Saved custody transfers" : "Batch registry"}</h2><p>{shipments ? "Look up verified transfers by lot code." : "View the registration details for a batch."}</p></div>
      <button type="button" className="secondary" onClick={showDemo}>Demo workspace</button>
    </div>
    {searchHost && createPortal(<form className="batch-actions" onSubmit={submit}>
      <label><span className="sr-only">Lot code</span><input placeholder="Search lot code" type="search" required maxLength={64} value={query} onChange={event => setQuery(event.target.value)} /></label>
      <button type="submit">{shipments ? "Search transfers" : "Search batches"}</button>
    </form>, searchHost)}
    {!current && <p role="status" className="notice">Loading {lookup?.lotCode || query}…</p>}
    {current?.error && <p role="alert" className="notice error">{current.error}</p>}
    {batch && shipments && <ShipmentRows transfers={batch.transfers} />}
    {batch && !shipments && <div className="table-wrap">
      <table>
        <thead><tr><th>Lot code</th><th>On-chain batch ID</th><th>Product ID</th><th>Quantity</th><th>Registration status</th></tr></thead>
        <tbody><tr>
          <td className="lot">{batch.lotCode}</td>
          <td>{batch.onChainBatchId ?? "—"}</td>
          <td>{batch.productId}</td>
          <td>{batch.quantity} {batch.unit === "case" && batch.quantity !== "1" ? "cases" : batch.unit}</td>
          <td><span className={status === "confirmed" ? "pill received" : "pill"}>{status[0].toUpperCase() + status.slice(1)}</span></td>
        </tr></tbody>
      </table>
    </div>}
    </section>
    {children}
    </div>
  </div>;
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

function MetricCards({ batch, shipments }) {
  const transfers = batch.transfers ?? [];
  const total = transfers.length;
  const done = transfers.filter(t => ["Received", "Resolved"].includes(t.custodyStatus)).length;
  const active = transfers.filter(t => t.custodyStatus === "InTransit" && !t.isOverdue).length;
  const attention = transfers.filter(t => t.isOverdue || t.custodyStatus === "Disputed").length;
  const items = shipments ? [
    ["Verified transfers", total],
    ["Completed", done],
    ["In transit", active],
    ["Needs attention", attention],
  ] : [
    ["On-chain batch ID", batch.onChainBatchId ?? "—"],
    ["Batch quantity", batch.quantity + " " + (batch.unit === "case" && batch.quantity !== "1" ? "cases" : batch.unit)],
    ["Product ID", batch.productId],
    ["Registration status", batch.submissionStatus.replace(/^./, c => c.toUpperCase())],
  ];
  return <div className="metrics" aria-label={shipments ? "Transfer summary for this lot" : "Batch summary"}>
    {items.map(([label, value]) => <div className="metric" key={label}>
      <div className="metric-label">{label}</div>
      <strong>{value}</strong>
    </div>)}
  </div>;
}
