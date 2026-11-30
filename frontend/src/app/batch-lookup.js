import { useEffect, useState } from "react";

const demoLot = "CHK-2026-0003";

export function rememberBatchLot(lotCode) {
  const url = new URL(window.location.href);
  url.searchParams.set("lot", lotCode);
  window.history.replaceState(window.history.state, "", url);
}

export default function BatchLookup({ showDemo }) {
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
        const response = await fetch(`/api/batches/${encodeURIComponent(lookup.lotCode)}`, {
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
  }, [lookup]);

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
      <div><h2 id="batch-title">Batch registry</h2><p>Look up a batch saved in MySQL.</p></div>
      <button type="button" className="secondary" onClick={showDemo}>Browser demo</button>
    </div>
    <form className="batch-actions" onSubmit={submit}>
      <label>Lot code<input type="search" required maxLength={64} value={query} onChange={event => setQuery(event.target.value)} /></label>
      <button type="submit">Look up batch</button>
    </form>
    {!current && <p role="status" className="notice">Loading {lookup?.lotCode || query}…</p>}
    {current?.error && <p role="alert" className="notice error">{current.error}</p>}
    {batch && <div className="table-wrap">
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
