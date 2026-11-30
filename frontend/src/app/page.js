"use client";

import { useEffect, useState } from "react";
import { applyAction, organisations, products, seed, storageKey } from "./ledger";
import { ActionForm } from "./forms";
import BatchLookup from "./batch-lookup";
import Wallet from "./wallet";

const tabs = ["Batches", "Shipments", "Local blockchain"];

export default function Home() {
  const [data, setData] = useState(seed);
  const [actor, setActor] = useState("supplier");
  const [tab, setTab] = useState("Batches");
  const [showDemoBatches, setShowDemoBatches] = useState(false);
  const [showDemoShipments, setShowDemoShipments] = useState(false);
  const [query, setQuery] = useState("");
  const [lot, setLot] = useState(null);
  const [form, setForm] = useState(null);
  const [feedback, setFeedback] = useState("");
  const [ready, setReady] = useState(false);
  const [now, setNow] = useState(0);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      try {
        const stored = localStorage.getItem(storageKey);
        if (stored) setData(JSON.parse(stored));
      } catch {
        setFeedback("Saved demo data could not be loaded.");
      }
      setNow(Date.now());
      setReady(true);
    });
    const timer = setInterval(() => setNow(Date.now()), 15000);
    return () => { cancelAnimationFrame(frame); clearInterval(timer); };
  }, []);

  function save(action, values) {
    const next = applyAction(data, action, actor, values);
    localStorage.setItem(storageKey, JSON.stringify(next));
    setData(next);
    setFeedback("Demo record saved.");
  }

  function open(action, preset = {}) {
    setFeedback("");
    setForm({ action, preset });
  }

  function changeTab(next) {
    setTab(next);
    setFeedback("");
  }

  function shipmentStatus(t) {
    return t.status === "In transit" && Date.parse(t.deadline) < now ? "Overdue" : t.status;
  }

  const selected = data.batches.find(b => b.id === lot);
  const visible = data.batches.filter(b => (b.id + " " + b.product).toLowerCase().includes(query.trim().toLowerCase()));
  const canDispatch = ["supplier", "centre"].includes(actor);

  function shipmentRows(transfers) {
    if (!transfers.length) return <p className="empty">No shipments recorded.</p>;
    return <div className="table-wrap"><table><thead><tr><th>Shipment</th><th>Route</th><th>Sent / received</th><th>Expected delivery</th><th>Status</th><th>Action</th></tr></thead><tbody>
      {transfers.map(t => <tr key={t.id}>
        <td><strong>{t.id}</strong><small>{t.batch}</small></td>
        <td>{organisations[t.from]}<small>→ {organisations[t.to]}</small></td>
        <td>{t.sent} / {t.received ?? "—"}</td>
        <td>{new Date(t.deadline).toLocaleString()}</td>
        <td><span className={"pill " + shipmentStatus(t).toLowerCase().replaceAll(" ", "-")}>{shipmentStatus(t)}</span>{t.reason && <small>{t.reason}</small>}{t.correction && <small>Correction: {t.correction}</small>}</td>
        <td>{actor === t.to && t.status === "In transit" && <button className="secondary" onClick={() => open("Receive", {batch:t.batch, transfer:t.id, sent:t.sent})}>Receive</button>}
          {(actor === t.from || actor === "quality") && t.status === "Disputed" && <button className="secondary" onClick={() => open("Resolve dispute", {batch:t.batch, transfer:t.id, received:t.received})}>Resolve</button>}</td>
      </tr>)}
    </tbody></table></div>;
  }

  return <>
    <header className="topbar"><div className="frame top-inner"><div className="brand"><span aria-hidden="true">F</span>Fieldlog</div><button className="secondary" onClick={() => changeTab("Local blockchain")}>Connect MetaMask</button></div></header>
    <main className="frame">
      <section className="hero"><div><p className="eyebrow">FOOD SUPPLY CHAIN</p><h1>Ingredient traceability</h1><p>Follow ingredient lots from supplier to distribution centre to restaurant.</p></div>
        {((tab === "Shipments" && showDemoShipments) || (tab === "Batches" && showDemoBatches)) && <label className="role">Browser demo · Switch organisation<select value={actor} onChange={e=>setActor(e.target.value)}>{Object.entries(organisations).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>}
      </section>
      <nav aria-label="Workspace" className="tabs">{tabs.map(t=><button key={t} aria-current={tab===t?"page":undefined} onClick={()=>changeTab(t)}>{t}</button>)}</nav>
      {feedback && <p className="notice" role="status">{feedback}</p>}
      {tab==="Local blockchain" && <Wallet/>}
      {tab==="Batches" && !showDemoBatches && <BatchLookup key="batch" showDemo={()=>setShowDemoBatches(true)}/>}
      {tab==="Batches" && showDemoBatches && <section className="panel">
        <div className="section-head"><div><h2>Browser demo batches</h2><p>Find a lot and view its custody history.</p></div><div className="batch-actions"><button className="secondary" onClick={()=>setShowDemoBatches(false)}>Saved batches</button>{actor==="supplier" && <button disabled={!ready} onClick={()=>open("Register batch")}>+ Register batch</button>}</div></div>
        <label className="search">Search batches<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Lot code or ingredient"/></label>
        {visible.length ? <div className="table-wrap"><table><thead><tr><th>Lot code</th><th>Ingredient</th><th>Quantity</th><th>Expiry</th><th>Status</th><th>History</th></tr></thead><tbody>{visible.map(b => {
          return <tr key={b.id}><td className="lot">{b.id}</td><td>{b.product}</td><td>{b.quantity} {products[b.product]}</td><td>{b.expires}</td><td><span className="pill received">Active</span></td><td><button className="secondary" onClick={()=>setLot(lot===b.id?null:b.id)}>{lot===b.id?"Hide history":"View history"}</button></td></tr>;
        })}</tbody></table></div> : <p className="empty">No matching batches.</p>}
        {selected && <div className="history"><h3>{selected.id} · Custody history</h3><p>Produced {selected.produced}</p>{shipmentRows(data.transfers.filter(t=>t.batch===selected.id))}</div>}
      </section>}
      {tab==="Shipments" && !showDemoShipments && <BatchLookup key="shipments" shipments showDemo={()=>setShowDemoShipments(true)}/>}
      {tab==="Shipments" && showDemoShipments && <section className="panel"><div className="section-head"><div><h2>Browser demo shipments</h2><p>Dispatch stock, confirm receipts and resolve shortfalls.</p></div><div className="batch-actions"><button className="secondary" onClick={()=>setShowDemoShipments(false)}>Saved shipments</button>{canDispatch && <button disabled={!ready} onClick={()=>open("Dispatch")}>+ Dispatch</button>}</div></div>{shipmentRows(data.transfers)}</section>}
      {form && <ActionForm {...form} actor={actor} data={data} save={save} close={()=>setForm(null)}/>}
    </main>
  </>;
}

