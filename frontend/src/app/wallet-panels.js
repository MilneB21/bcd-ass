import { useEffect, useState } from "react";
import { readDispatchRecipients, readDispatchStock, readWalletTasks } from "./wallet-workflow";

export function TaskPanel({ session, revision, disabled, onOpenLot }) {
  const [refresh, setRefresh] = useState(0);
  const [snapshot, setSnapshot] = useState(null);
  const current = snapshot?.refresh === refresh && snapshot.revision === revision ? snapshot : null;

  useEffect(() => {
    let cancelled = false;
    readWalletTasks(session).then(
      tasks => { if (!cancelled) setSnapshot({ refresh, revision, tasks }); },
      error => { if (!cancelled) setSnapshot({ refresh, revision, error: error.shortMessage || error.message }); },
    );
    return () => { cancelled = true; };
  }, [session, refresh, revision]);

  return <section className="history" aria-labelledby="wallet-tasks-title">
    <div className="section-head">
      <h3 id="wallet-tasks-title">My tasks</h3>
      <button type="button" className="secondary" disabled={disabled || !current} onClick={() => setRefresh(value => value + 1)}>Refresh tasks</button>
    </div>
    {!current ? <p role="status">Loading tasks…</p> :
      current.error ? <p role="status">{current.error}</p> :
      current.tasks.length ? <ul className="wallet-tasks">
        {current.tasks.map(item => <li key={item.section === "withdrawals" ? item.lot : item.section}>
          <div><strong>{item.label}</strong><small>{item.lot} · {item.detail}</small></div>
          <button type="button" className="secondary" disabled={disabled} onClick={() => onOpenLot(item.lot, item.section)}>Open lot</button>
        </li>)}
      </ul> : <p>No pending tasks for this wallet.</p>}
  </section>;
}

export function DispatchFields({ session, initialBatchId, revision, disabled }) {
  const [id, setId] = useState(initialBatchId || "");
  const [details, setDetails] = useState(null);
  const [destinations, setDestinations] = useState(null);
  const validId = /^[1-9]\d*$/.test(id);
  const stock = details?.id === id && details.revision === revision ? details : null;

  useEffect(() => {
    let cancelled = false;
    readDispatchRecipients(session).then(
      options => { if (!cancelled) setDestinations({ options }); },
      error => { if (!cancelled) setDestinations({ error: error.shortMessage || error.message }); },
    );
    return () => { cancelled = true; };
  }, [session]);

  useEffect(() => {
    if (!validId) return;
    let cancelled = false;
    readDispatchStock(session, id).then(
      data => { if (!cancelled) setDetails({ id, revision, ...data }); },
      error => { if (!cancelled) setDetails({ id, revision, error: error.shortMessage || error.message }); },
    );
    return () => { cancelled = true; };
  }, [session, id, validId, revision]);

  const active = stock?.batch?.status === 0n;
  const canDispatch = active && stock.balance > 0n && destinations?.options?.length > 0;
  return <>
    <label>Batch ID<input name="id" type="number" value={id} onChange={event => { setId(event.target.value); setDetails(null); }} readOnly={Boolean(initialBatchId)} min="1" required/></label>
    {validId && <p role="status" className="notice">{stock?.error || (stock?.batch ?
      `${stock.batch.lotCode} · ${stock.balance} ${stock.unit} available${active ? "" : " · Dispatch is blocked for this batch."}` : "Checking available stock…")}</p>}
    <label>Recipient<select name="to" disabled={!destinations?.options?.length} defaultValue="" required>
      <option value="" disabled>Choose a destination</option>
      {destinations?.options?.map(({ address, name }) => <option key={address} value={address}>{name}</option>)}
    </select></label>
    {destinations?.error && <p role="status">{destinations.error}</p>}
    {destinations?.options?.length === 0 && <p>No eligible destinations found.</p>}
    <label>Quantity<input name="qty" type="number" min="1" max={stock?.balance?.toString()} step="1" required/></label>
    <label>Transporter wallet (optional)<input name="transporter"/></label>
    <label>Expected delivery<input type="datetime-local" name="deadline" required/></label>
    <label>Delivery note SHA-256 (optional)<input name="digest" placeholder="0x…"/></label>
    <button disabled={disabled || !canDispatch}>{disabled ? "Working…" : "Review in MetaMask"}</button>
  </>;
}
