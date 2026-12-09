"use client";

import { useEffect, useState } from "react";
import { applyAction, organisations, products, seed, storageKey } from "./ledger";
import { ActionForm } from "./forms";
import BatchLookup from "./batch-lookup";
import Wallet from "./wallet";
import Administration, { administrationActions } from "./administration";
import Member4Workspace from "./member4";
import { workspaceFor, WorkspaceOverview } from "./role-workspace";
import { useWalletSession } from "./wallet-session";
import { TaskPanel } from "./wallet-panels";

const navIcons = ["M3 7h18v14H3z M7 3h10l4 4H3z M9 11h6", "M3 5h11v12H3z M14 9h4l3 4v4h-7 M7 20h.01 M18 20h.01", "M9 15l6-6 M7 17l-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0 M17 7l1-1a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0"];

export default function Home() {
  const wallet = useWalletSession();
  if (!wallet.session) return <main className="wallet-login">
    <section className="panel login-card" aria-labelledby="login-title">
      <div className="brand"><span aria-hidden="true">F</span>Fieldlog</div>
      <h1 id="login-title">Sign in to Fieldlog</h1>
      <p>Connect MetaMask to open your supply chain workspace.</p>
      <button type="button" onClick={() => wallet.connect()} disabled={wallet.busy}>{wallet.busy ? "Connecting…" : "Connect MetaMask"}</button>
      <small>Use Hardhat Local · Chain ID 31337 · RPC http://127.0.0.1:8545</small>
      {wallet.error && <p role="alert" className="notice error">{wallet.error}</p>}
    </section>
  </main>;
  return <Dashboard key={wallet.session.address} {...wallet}/>;
}

function Dashboard({ session, connect, signOut }) {
  const [data, setData] = useState(seed);
  const [actor, setActor] = useState("supplier");
  const [searchHost, setSearchHost] = useState(null);
  const workspace = workspaceFor(session.role);
  const tabs = ["Overview", "Batches", "Shipments", ...(workspace.actions.length ? ["Blockchain"] : []), ...workspace.links.map(([name]) => name)];
  const [tab, setTab] = useState(session.role === "ADMIN" ? "Administration" : "Overview");
  const [selectedTask, setSelectedTask] = useState(workspace.actions[0] || "Trace batch");
  const [operationContext, setOperationContext] = useState(null);
  const [lotLink, setLotLink] = useState({ code: "", section: "" });
  const [selectedAdminAction, setSelectedAdminAction] = useState(administrationActions[0]);
  const [expandedMenu, setExpandedMenu] = useState(session.role === "ADMIN" ? "Administration" : null);
  const [operationBusy, setOperationBusy] = useState(false);
  const [demoMode, setDemoMode] = useState(false);
  const [query, setQuery] = useState("");
  const [lot, setLot] = useState(null);
  const [form, setForm] = useState(null);
  const [feedback, setFeedback] = useState("");
  const [ready, setReady] = useState(false);
  const [now, setNow] = useState(0);

  useEffect(() => {
    function readLotLink() {
      const url = new URL(window.location.href);
      const code = url.searchParams.get("lot")?.trim().toUpperCase() || "";
      const section = url.hash.slice(1);
      setLotLink({ code, section });
      setOperationContext(null);
      if (code && section === "withdrawals" && workspace.links.some(([name]) => name === "Withdrawals")) {
        setTab("Withdrawals");
      } else if (code && workspace.actions.includes("Trace batch")) {
        setSelectedTask("Trace batch");
        setExpandedMenu("Blockchain");
        setTab("Blockchain");
      } else {
        setTab(session.role === "ADMIN" ? "Administration" : "Overview");
      }
    }
    const frame = requestAnimationFrame(() => {
      readLotLink();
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
    window.addEventListener("popstate", readLotLink);
    return () => { cancelAnimationFrame(frame); clearInterval(timer); window.removeEventListener("popstate", readLotLink); };
  }, [session.role, workspace]);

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

  function changeTab(next, action, context = null) {
    if (operationBusy) return;
    if (action) {
      const allowed = next === "Administration" && session.role === "ADMIN" ? administrationActions : workspace.actions;
      if (!allowed.includes(action)) return;
      if (next === "Administration") setSelectedAdminAction(action);
      else { setSelectedTask(action); setOperationContext(context); }
    }
    if (["Blockchain", "Administration"].includes(next)) setExpandedMenu(next);
    if (!["Batches", "Shipments"].includes(next)) setDemoMode(false);
    setTab(next);
    setFeedback("");
  }

  function rememberLot(code, section = "") {
    const url = new URL(window.location.href);
    url.searchParams.set("lot", code);
    url.hash = section;
    if (url.href !== window.location.href) window.history.pushState(null, "", url);
    setLotLink({ code, section });
  }

  function openTaskLot(code, section) {
    if (operationBusy) return;
    rememberLot(code, section);
    changeTab(section === "withdrawals" ? "Withdrawals" : "Blockchain", section === "withdrawals" ? undefined : "Trace batch");
  }

  function shipmentStatus(t) {
    return t.status === "In transit" && Date.parse(t.deadline) < now ? "Overdue" : t.status;
  }

  const selected = data.batches.find(b => b.id === lot);
  const visible = data.batches.filter(b => (b.id + " " + b.product).toLowerCase().includes(query.trim().toLowerCase()));
  const canDispatch = ["supplier", "centre"].includes(actor);
  const demoGuidance = {
    supplier: "Register a batch in Batches, or dispatch stock to Shah Alam DC from Shipments.",
    centre: "In Shipments, receive a supplier delivery or dispatch available stock to either restaurant.",
    restaurantA: "Find the shipment addressed to Bukit Jalil Restaurant and select Receive.",
    restaurantB: "Find the shipment addressed to Puchong Restaurant and select Receive.",
    quality: "Find a disputed shipment and select Resolve to record the correction.",
  };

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

  return <div className="dashboard">
    <aside className="sidebar">
      <div className="brand"><span aria-hidden="true">F</span>Fieldlog</div>

      <nav aria-label="Workspace" className="tabs">
        {tabs.map((name, index) => {
          const actions = name === "Blockchain" ? workspace.actions : name === "Administration" ? administrationActions : null;
          const label = name === "Blockchain" ? (["AUDITOR", "VIEWER"].includes(session.role) ? "Traceability" : "Operations") : name;
          const icon = <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round"><path d={navIcons[index % navIcons.length]}/></svg>;
          if (!actions) return <button key={name} type="button" disabled={operationBusy} aria-current={tab === name ? "page" : undefined} onClick={() => changeTab(name)}>{icon}{label}</button>;
          const expanded = expandedMenu === name;
          const activeAction = name === "Administration" ? selectedAdminAction : selectedTask;
          const submenuId = `${name.toLowerCase()}-navigation`;
          return <div key={name} className="nav-group">
            <button type="button" className="nav-group-toggle" disabled={operationBusy}
              aria-expanded={expanded} aria-controls={submenuId} data-active={tab === name}
              onClick={() => setExpandedMenu(expanded ? null : name)}>
              {icon}<span>{label}</span>
              <svg className="nav-chevron" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="m7 10 5 5 5-5"/></svg>
            </button>
            <ul id={submenuId} className="operation-submenu" hidden={!expanded}>
              {actions.map(action => <li key={action}>
                <button type="button" disabled={operationBusy}
                  aria-current={tab === name && activeAction === action ? "page" : undefined}
                  onClick={() => changeTab(name, action)}>{action}</button>
              </li>)}
            </ul>
          </div>;
        })}
      </nav>
      <div className="sidebar-footer">Group 7 · Food supply chain</div>
    </aside>
    <header className="topbar"><div className="frame top-inner"><span className="top-title">{tab === "Blockchain" ? selectedTask : tab === "Administration" ? selectedAdminAction : tab}</span><div className="top-search" ref={setSearchHost}/><div className="session-controls">
        <span title={session.address}>{session.org || "Viewer"} · {session.role.replaceAll("_", " ")}</span>
        {session.accounts.length > 1 && <select disabled={operationBusy} aria-label="Connected wallet account" value={session.address}
          onChange={e => connect({ request: false, selectedAddress: e.target.value })}>
          {session.accounts.map(address => <option key={address} value={address} title={address}>{session.accountNames[address]}</option>)}
        </select>}
        <button type="button" disabled={operationBusy} onClick={() => connect({ changePermissions: true })}>Switch account</button>
        <button type="button" disabled={operationBusy} onClick={signOut}>Sign out</button>
      </div></div></header>
    <main className="frame">
      <section className="hero"><div><h1>{workspace.title}</h1><p>{workspace.description}</p></div>
        {(demoMode && tab !== "Blockchain") && <label className="role">Demo identity · Switch organisation<select value={actor} onChange={e=>{setActor(e.target.value); setForm(null); setFeedback("");}}>{Object.entries(organisations).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>}
      </section>
      {tab === "Shipments" && demoMode && <p className="notice">{demoGuidance[actor]}</p>}
      {feedback && <p className="notice" role="status">{feedback}</p>}
      {tab === "Overview" && <>
        <WorkspaceOverview session={session} navigate={changeTab}/>
        {workspace.actions.length > 0 && <TaskPanel session={session} revision={0} disabled={operationBusy} onOpenLot={openTaskLot}/>}
      </>}
      {demoMode && <p className="notice">Browser demo · {organisations[actor]}. Changes are saved on this device. Connected wallet · {session.org || session.address}.</p>}
      {workspace.actions.length > 0 && <div hidden={tab !== "Blockchain"}><Wallet
        key={`${selectedTask}:${operationContext?.id || ""}`} initialTask={selectedTask} context={operationContext}
        session={session} visible={tab === "Blockchain"} lotLink={lotLink} onRememberLot={rememberLot}
        onChooseTask={(action, context) => changeTab("Blockchain", action, context)} onBusyChange={setOperationBusy}/></div>}
      {session.role === "ADMIN" && <div hidden={tab !== "Administration"}><Administration key={selectedAdminAction} initialAction={selectedAdminAction} session={session} onBusyChange={setOperationBusy}/></div>}
      {(tab === "Evidence" || tab === "Withdrawals") && workspace.links.some(([name]) => name === tab) && <Member4Workspace
        key={`${tab}:${lotLink.code}`} session={session} section={tab} initialLot={lotLink.code} onBusyChange={setOperationBusy}/> }
      {tab==="Batches" && !demoMode && <BatchLookup searchHost={searchHost} key="batch" showDemo={()=>setDemoMode(true)}><CustodyCheckpoints/></BatchLookup>}
      {tab==="Batches" && demoMode && <section className="panel">
        <div className="section-head"><div><h2>Browser demo batches</h2><p>Find a lot and view its custody history.</p></div><div className="batch-actions"><button className="secondary" onClick={()=>setDemoMode(false)}>Return to batch records</button>{actor==="supplier" && <button disabled={!ready} onClick={()=>open("Register batch")}>+ Register batch</button>}</div></div>
        <label className="search">Search batches<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Lot code or ingredient"/></label>
        {visible.length ? <div className="table-wrap"><table><thead><tr><th>Lot code</th><th>Ingredient</th><th>Quantity</th><th>Expiry</th><th>Status</th><th>History</th></tr></thead><tbody>{visible.map(b => {
          return <tr key={b.id}><td className="lot">{b.id}</td><td>{b.product}</td><td>{b.quantity} {products[b.product]}</td><td>{b.expires}</td><td><span className="pill received">Active</span></td><td><button className="secondary" onClick={()=>setLot(lot===b.id?null:b.id)}>{lot===b.id?"Hide history":"View history"}</button></td></tr>;
        })}</tbody></table></div> : <p className="empty">No matching batches.</p>}
        {selected && <div className="history"><h3>{selected.id} · Custody history</h3><p>Produced {selected.produced}</p>{shipmentRows(data.transfers.filter(t=>t.batch===selected.id))}</div>}
      </section>}
      {tab==="Shipments" && !demoMode && <BatchLookup searchHost={searchHost} key="shipments" shipments showDemo={()=>setDemoMode(true)}/>}
      {tab==="Shipments" && demoMode && <section className="panel"><div className="section-head"><div><h2>Browser demo shipments</h2><p>Dispatch stock, confirm receipts and resolve shortfalls.</p></div><div className="batch-actions"><button className="secondary" onClick={()=>setDemoMode(false)}>Return to shipment records</button>{canDispatch && <button disabled={!ready} onClick={()=>open("Dispatch")}>+ Dispatch</button>}</div></div>{shipmentRows(data.transfers)}</section>}
      {form && <ActionForm {...form} actor={actor} data={data} save={save} close={()=>setForm(null)}/>}
    </main>
  </div>;
}

function CustodyCheckpoints() {
  return <section className="route-guide" aria-labelledby="route-title">
        <div className="route-heading"><h2 id="route-title">Custody checkpoints</h2><span>Standard workflow</span></div>
        <ol className="route-steps">
          <li><span className="route-node" aria-hidden="true"/><div><strong>Supplier</strong><small>Registers the batch and dispatches stock.</small></div></li>
          <li><span className="route-node" aria-hidden="true"/><div><strong>Distribution centre</strong><small>Confirms receipt and dispatches to restaurants.</small></div></li>
          <li><span className="route-node" aria-hidden="true"/><div><strong>Restaurant</strong><small>Confirms the delivered quantity or reports a shortfall.</small></div></li>
        </ol>
      </section>;
}
