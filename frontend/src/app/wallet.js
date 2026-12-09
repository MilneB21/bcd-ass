import { useEffect, useRef, useState } from "react";
import { BrowserProvider, Contract, getAddress, isHexString, ZeroAddress, ZeroHash, isAddress } from "ethers";
import access from "../abi/accessRegistry.json";
import registry from "../abi/batchRegistry.json";
import custody from "../abi/custodyLedger.json";
import deployment from "../abi/deployment.json";
import { readTrace, TraceResults } from "./chain-trace";
import { canReportException, getTransferAction } from "./transfer-action.mjs";
import { rememberBatchLot } from "./batch-lookup";
import Member4Workspace from "./member4";
import { DispatchFields, TaskPanel } from "./wallet-panels";
import { readDispatchStock } from "./wallet-workflow";

const addresses = {
  access:process.env.NEXT_PUBLIC_ACCESS_REGISTRY_ADDRESS || deployment.contracts.AccessRegistry,
  batch:process.env.NEXT_PUBLIC_BATCH_REGISTRY_ADDRESS || deployment.contracts.BatchRegistry,
  ledger:process.env.NEXT_PUBLIC_CUSTODY_LEDGER_ADDRESS || deployment.contracts.CustodyLedger,
};
const time = date => Math.floor(new Date(date).getTime()/1000);
const accountNames = new Map(deployment.accounts.map(account => [account.address.toLowerCase(), account.name]));

async function postJson(url, payload) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

function transferUrl(lotCode) {
  return `/api/batches/${encodeURIComponent(lotCode)}/transfers`;
}

export default function Wallet({ lotLink, onOpenLot }) {
  const [session,setSession] = useState(null);
  const [message,setMessage] = useState("");
  const [trace, setTrace] = useState(null);
  const [revision, setRevision] = useState(0);
  const [hash,setHash] = useState("");
  const [busy,setBusy] = useState(false);
  const [pendingSync, setPendingSync] = useState(null);
  const [selection, setSelection] = useState(null);
  const [dispatchBatchId, setDispatchBatchId] = useState("");
  const [receivedQuantity, setReceivedQuantity] = useState("");
  const transferInput = useRef(null);
  const actionForm = useRef(null);
  const version = useRef(0);
  const { code: activeLot } = lotLink;
  const task = selection?.lot === activeLot ? selection.action : "Trace batch";
  const selectedTransfer = selection?.lot === activeLot ? selection.transfer : null;
  const currentTrace = trace?.session === session && trace?.lot === activeLot && trace?.revision === revision ? trace : null;

  useEffect(() => {
    if (!session || !activeLot) return;
    let cancelled = false;
    readTrace(session.batch, session.ledger, activeLot).then(
      result => { if (!cancelled) setTrace({ session, lot: activeLot, revision, result }); },
      error => { if (!cancelled) setTrace({ session, lot: activeLot, revision, error: error.shortMessage || error.message }); },
    );
    return () => { cancelled = true; };
  }, [session, activeLot, revision]);
  useEffect(() => {
    if (!currentTrace?.result || !lotLink.section) return;
    const target = document.getElementById(lotLink.section);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest" });
  }, [currentTrace, lotLink]);
  useEffect(() => {
    if (selectedTransfer) transferInput.current?.focus();
    else if (task === "Dispatch" && dispatchBatchId) actionForm.current?.focus();
  }, [selectedTransfer, task, dispatchBatchId]);
  useEffect(()=>{
    const wallet = window.ethereum;
    function invalidate() { version.current++; }
    function reset() {
      invalidate();
      setSession(null); setHash(""); setBusy(false); setSelection(null); setDispatchBatchId("");
      setReceivedQuantity("");
      setMessage("Wallet context changed. Connect to read the current account.");
    }
    wallet?.on?.("accountsChanged",reset); wallet?.on?.("chainChanged",reset);
    return ()=>{invalidate(); wallet?.removeListener?.("accountsChanged",reset); wallet?.removeListener?.("chainChanged",reset);};
  },[]);
  async function connect({ changePermissions = false, selectedAddress } = {}) {
    setMessage(""); setBusy(true);
    let token = ++version.current;
    try {
      const wallet = window.ethereum;
      if (!wallet) throw new Error("Open this page in a browser with the MetaMask extension.");
      if (changePermissions) {
        await wallet.request({ method: "wallet_requestPermissions", params: [{ eth_accounts: {} }] });
      }
      const method = changePermissions || selectedAddress ? "eth_accounts" : "eth_requestAccounts";
      const connected = await wallet.request({ method });
      if (!selectedAddress) token = version.current;
      const accounts = [...new Set(connected.map(getAddress))];
      const target = selectedAddress || accounts[0];
      if (!accounts.includes(target)) throw new Error("Choose an account that MetaMask has connected to this app.");

      const provider = new BrowserProvider(wallet);
      if ((await provider.getNetwork()).chainId !== 31337n) throw new Error("Select Hardhat Local in MetaMask. RPC 127.0.0.1:8545, chain ID 31337.");
      if ((await provider.getCode(addresses.access)) === "0x") throw new Error("Deploy Member 1’s contracts locally and check the exported addresses.");
      const signer = await provider.getSigner(target);
      const address = await signer.getAddress();
      const roles = new Contract(addresses.access,access.abi,provider);
      const [org,active] = await Promise.all([roles.getOrganisation(address),roles.isActive(address)]);
      const role = active ? Object.keys(deployment.roles).find(r=>deployment.roles[r]===org.role) : "VIEWER";
      if (version.current === token) {
        setSession({address,accounts,role,org:org.name, access:roles, batch:new Contract(addresses.batch,registry.abi,signer),ledger:new Contract(addresses.ledger,custody.abi,signer)});
        setSelection(null); setHash(""); setDispatchBatchId("");
        setReceivedQuantity("");
      }
    } catch(e) { if (version.current === token) setMessage(e.shortMessage || e.message); }
    finally { if (version.current === token) setBusy(false); }
  }
  function chooseTask(action, transfer = null, batchId = "") {
    setSelection({ action, transfer, lot: activeLot });
    setDispatchBatchId(batchId);
    setReceivedQuantity("");
    setHash("");
    setMessage("");
  }
  function openTaskLot(code, target) {
    chooseTask("Trace batch");
    onOpenLot(code, target);
  }
  async function copyLotLink() {
    const url = new URL(window.location.href);
    url.searchParams.set("lot", activeLot);
    url.hash = "";
    try {
      await navigator.clipboard.writeText(url.href);
      setMessage("Lot link copied.");
    } catch {
      setMessage(`Copy this lot link: ${url.href}`);
    }
  }
  async function run(e) {
    e.preventDefault();
    const f=Object.fromEntries(new FormData(e.currentTarget));
    const token=version.current;
    const current=()=>token===version.current;
    setBusy(true); setHash(""); setMessage("");
    try {
      if (task==="Trace batch") {
        const code = f.lot.trim().toUpperCase();
        if (!code) throw new Error("Enter a lot code.");
        onOpenLot(code);
        if (code === activeLot) setRevision(value => value + 1);
        return;
      }
      if (task === "Register batch") {
        setMessage("Saving the MySQL draft…");
        const draft = await postJson("/api/batches", {
          productId: f.product, lotCode: f.lot,
          quantity: f.qty, productionDate: time(f.produced), expiryDate: time(f.expires),
        });
        if (!current()) return;
        let confirmed = draft;
        if (draft.submissionStatus === "pending") {
          setMessage("Waiting for your wallet signature…");
          const tx = await session.batch.registerBatch(
            draft.productId, draft.lotCode, draft.quantity, draft.productionDate, draft.expiryDate, draft.dataHash,
          );
          if (current()) {
            setHash(tx.hash);
            setMessage("Submitted · waiting for a block…");
          }
          const receipt = await tx.wait();
          if (!receipt || receipt.status !== 1) throw new Error("Transaction was not confirmed.");
          if (current()) setMessage("Verifying the receipt and updating MySQL…");
          confirmed = await postJson(`/api/batches/${encodeURIComponent(draft.lotCode)}/confirm`, { txHash: receipt.hash });
        }
        if (current()) {
          rememberBatchLot(confirmed.lotCode);
          setHash(confirmed.txHash);
          setMessage(`${confirmed.lotCode} · batch #${confirmed.onChainBatchId} confirmed in MySQL.`);
        }
        return;
      }
      if (f.digest && !isHexString(f.digest.trim(), 32)) throw new Error("Enter the SHA-256 digest as 0x and 64 hex digits.");
      const transferAction = { Dispatch: "dispatch", Receive: "delivery", "Resolve dispute": "correction" }[task];
      const transfer = transferAction && transferAction !== "dispatch" ? await session.ledger.getTransfer(f.id) : null;
      // A traced row can go stale while another wallet updates the transfer.
      if (transfer && getTransferAction(session, transfer) !== task) {
        const action = task === "Receive" ? "receive this transfer" : "resolve this dispute";
        throw new Error(`This wallet cannot ${action} in its current state. Trace the batch again to refresh its status.`);
      }
      const transferId = transfer?.id.toString();
      const isException = task === "Report exception";
      let lotCode;
      if (transferAction) {
        lotCode = (await session.batch.getBatch(transfer?.batchId ?? f.id)).lotCode;
        const response = await fetch(transferUrl(lotCode), { cache: "no-store" });
        const history = await response.json();
        if (!response.ok) throw new Error(history.error);
        if (transfer && !history.transfers.some(saved => saved.transferId === transferId)) {
          throw new Error("Save this transfer's dispatch receipt to MySQL before recording delivery or correction.");
        }
      }
      if (!current()) return;
      setMessage("Waiting for your wallet signature…");
      let tx;
      if(task==="Dispatch") {
        if(!isAddress(f.to)) throw new Error("Choose a recipient organisation.");
        const transporter = f.transporter.trim() || ZeroAddress;
        if (!isAddress(transporter)) throw new Error("Enter a valid transporter wallet address.");
        const [stock, block, recipient, active] = await Promise.all([
          readDispatchStock(session, f.id),
          session.batch.runner.provider.getBlock("latest"),
          session.access.getOrganisation(f.to),
          session.access.isActive(f.to),
        ]);
        const role = session.role === "SUPPLIER" ? "DISTRIBUTION_CENTRE" : "RESTAURANT";
        if (!active || recipient.role !== deployment.roles[role]) throw new Error("This recipient is no longer eligible.");
        if (stock.batch.status !== 0n) throw new Error("This batch is on hold or withdrawn.");
        const quantity = BigInt(f.qty);
        if (quantity <= 0n || quantity > stock.balance) throw new Error(`Enter a quantity from 1 to ${stock.balance} ${stock.unit}.`);
        const deadline = time(f.deadline);
        if (!block || !Number.isFinite(deadline) || deadline <= Math.max(block.timestamp, Math.floor(Date.now() / 1000))) {
          throw new Error("Choose an expected delivery time in the future.");
        }
        if (!current()) return;
        tx = await session.ledger.createTransfer(f.id, f.to, quantity, deadline, f.digest.trim() || ZeroHash, transporter);
      }
      if(task==="Receive") {
        const counted=BigInt(f.qty);
        if(counted>transfer.quantitySent) throw new Error("Received count exceeds the dispatch quantity.");
        if(counted<transfer.quantitySent && !f.reason.trim()) throw new Error("Explain the quantity difference.");
        tx=counted===transfer.quantitySent ? await session.ledger.confirmReceipt(f.id) : await session.ledger.disputeReceipt(f.id,counted,f.reason.trim());
      }
      if (task === "Update shipment") {
        tx = await session.ledger.updateShipmentStatus(f.id, f.stage, f.note.trim());
      }
      if (isException) {
        const [shipment, overdue] = await Promise.all([session.ledger.getTransfer(f.id), session.ledger.isOverdue(f.id)]);
        if (!canReportException(session, shipment, overdue)) throw new Error("This wallet can only report delayed or missing shipments on an eligible overdue transfer.");
        const reason = f.reason.trim();
        if (!reason || !["0", "1"].includes(f.exception)) throw new Error("Choose an exception type and enter the reason.");
        if (!current()) return;
        tx = await session.ledger.flagException(f.id, f.exception, reason);
      }
      if (task === "Resolve dispute") {
        const quantity = f.accepted ? BigInt(f.accepted) : transfer.quantityReported;
        const reason = f.reason.trim();
        if (!reason) throw new Error("Enter the reason for the correction.");
        if (quantity > transfer.quantitySent) throw new Error("Accepted quantity exceeds the dispatch quantity.");
        tx = await session.ledger.recordCorrection(f.id, quantity, reason);
      }
      if(current()){setHash(tx.hash);setMessage("Submitted · waiting for a block…");}
      const receipt=await tx.wait();
      if(!receipt || receipt.status!==1) throw new Error("Transaction was not confirmed.");
      if (current()) setRevision(value => value + 1);
      if (transferAction) {
        const sync = { lotCode, action: transferAction, txHash: receipt.hash, transferId };
        if (current()) {
          setPendingSync(sync);
          setMessage("Verifying the transfer receipt and updating MySQL…");
        }
        const saved = await postJson(transferUrl(lotCode), sync);
        if (current()) showSavedTransfer(lotCode, saved);
      } else if (current()) {
        setMessage(`${isException ? "Shipment exception" : "Shipment stage"} confirmed on Hardhat in block ${receipt.blockNumber}.`);
        if (isException) {
          setSelection(null);
        }
      }
    } catch(err) { if(current()) setMessage(err.code==="ACTION_REJECTED"?"Wallet request declined.":err.shortMessage || err.message); }
    finally { if(current()) setBusy(false); }
  }
  function showSavedTransfer(lotCode, saved) {
    rememberBatchLot(lotCode);
    setPendingSync(null);
    setHash(saved.txHash);
    setMessage(`Transfer #${saved.transferId} · ${saved.custodyStatus} saved in MySQL.`);
  }
  async function retryTransferSync() {
    setBusy(true);
    setMessage("Verifying the existing transaction…");
    try {
      const saved = await postJson(transferUrl(pendingSync.lotCode), pendingSync);
      showSavedTransfer(pendingSync.lotCode, saved);
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }
  const actions=["Trace batch"];
  if(session?.role==="SUPPLIER") actions.push("Register batch","Dispatch");
  if(session?.role==="DISTRIBUTION_CENTRE") actions.push("Dispatch","Receive");
  if(session?.role==="RESTAURANT") actions.push("Receive");
  if (["SUPPLIER", "DISTRIBUTION_CENTRE", "QUALITY_OFFICER"].includes(session?.role)) actions.push("Resolve dispute");
  if (session?.role === "TRANSPORTER") actions.push("Update shipment");
  if (selectedTransfer && !actions.includes(task)) actions.push(task);
  const reportingShortage = task === "Receive" && selectedTransfer && /^\d+$/.test(receivedQuantity)
    && BigInt(receivedQuantity) < selectedTransfer.contractTransfer.quantitySent;
  const actionsDisabled = busy || Boolean(pendingSync);
  return <><section className="panel wallet"><h2>Local blockchain</h2><p>Connect MetaMask to Hardhat on chain 31337. Batch registration saves your draft and updates MySQL after the transaction is verified.</p>
    {!session ? <button onClick={()=>connect()} disabled={busy}>{busy?"Connecting…":"Connect MetaMask"}</button> : <>
      <div className="wallet-id">
        <strong>{session.org || "Reader"} · {session.role}</strong>
        <code>{session.address}</code>
        {session.accounts.length > 1 && <label>Wallet account<select aria-label="Wallet account" disabled={busy}
          value={session.address} onChange={event=>connect({ selectedAddress: event.target.value })}>
          {session.accounts.map(address=><option key={address} value={address}>
            {accountNames.get(address.toLowerCase()) || address}
          </option>)}
        </select></label>}
        <button type="button" className="secondary" disabled={busy}
          onClick={()=>connect({ changePermissions: true })}>Change connected accounts</button>
      </div>
      <label>Action<select aria-label="Wallet action" disabled={busy} value={task} onChange={e=>chooseTask(e.target.value)}>{actions.map(a=><option key={a}>{a}</option>)}</select></label>
      <form key={`${task}:${selectedTransfer?.id || dispatchBatchId || activeLot}`} ref={actionForm} tabIndex={-1} onSubmit={run}><fieldset disabled={actionsDisabled}>
        {["Register batch","Trace batch"].includes(task) && <label>Lot code<input name="lot" required defaultValue={task==="Trace batch"?activeLot || "CHK-2026-0001":""}/></label>}
        {task==="Register batch" && <><label>Product<select name="product"><option value="1">Chicken fillet · case</option><option value="2">Beef patty · case</option><option value="3">Lettuce · kg</option><option value="4">Cheese slice · case</option></select></label><div className="row"><label>Production date<input type="date" name="produced" required/></label><label>Expiry date<input name="expires" type="date" required/></label></div></>}
        {task==="Dispatch" && <DispatchFields session={session} initialBatchId={dispatchBatchId} revision={revision} disabled={actionsDisabled}/>}
        {selectedTransfer && <p>{activeLot} · {selectedTransfer.from} → {selectedTransfer.to} · {selectedTransfer.sent} sent{task === "Resolve dispute" && ` · ${selectedTransfer.reported} reported`}</p>}
        {["Receive", "Update shipment", "Resolve dispute", "Report exception"].includes(task) && <label>Transfer ID<input name="id" type="number" min="1" defaultValue={selectedTransfer?.id} readOnly={Boolean(selectedTransfer)} required/></label>}
        {task === "Receive" ? <label>Actual received quantity<input ref={transferInput} name="qty" type="number" min="0" max={selectedTransfer?.sent} step="1" value={receivedQuantity} onChange={event=>setReceivedQuantity(event.target.value)} required/></label> :
          task === "Register batch" && <label>Quantity<input name="qty" type="number" min="1" step="1" required/></label>}
        {task==="Receive" && <label>Reason if short<input name="reason" required={Boolean(reportingShortage)}/></label>}
        {task === "Update shipment" && <>
          <label>Shipment stage<select name="stage"><option value="1">Picked up</option><option value="2">On the way</option><option value="3">Arrived</option></select></label>
          <label>Note (optional)<input name="note"/></label>
        </>}
        {task === "Resolve dispute" && <>
          {session.role === "QUALITY_OFFICER" && <label>Accepted quantity (leave blank to use the reported quantity)<input name="accepted" type="number" min="0" step="1"/></label>}
          <label>Reason<input ref={transferInput} name="reason" required/></label>
        </>}
        {task === "Report exception" && <>
          <label>Exception<select name="exception" defaultValue="0"><option value="0">Delayed</option><option value="1">Missing</option></select></label>
          <label>Reason<input ref={transferInput} name="reason" required/></label>
        </>}
        {task !== "Dispatch" && <button>{busy?"Working…":task==="Trace batch"?"Look up batch":reportingShortage?"Report shortage in MetaMask":"Review in MetaMask"}</button>}
      </fieldset></form></>}
    {message && <p role="status" className="notice">{message}</p>}
    {pendingSync && <button type="button" className="secondary" disabled={busy} onClick={retryTransferSync}>Retry MySQL sync</button>}
    {hash && <p className="wrap">Transaction <code>{hash}</code></p>}
  </section>
  {session && <section className="panel" aria-label="Blockchain records">
    <TaskPanel key={session.address} session={session} revision={revision} disabled={actionsDisabled} onOpenLot={openTaskLot}/>
    {activeLot && <>
      <div className="batch-actions">
        <button type="button" className="secondary" onClick={copyLotLink}>Copy lot link</button>
        <button type="button" className="secondary" disabled={!currentTrace || busy} onClick={() => setRevision(value => value + 1)}>Refresh lot</button>
      </div>
      {!currentTrace && <p role="status">Loading {activeLot}…</p>}
      {currentTrace?.error && <p className="notice" role="status">{currentTrace.error}</p>}
      {currentTrace?.result && <TraceResults trace={currentTrace.result} session={session}
        onTransferAction={chooseTask} actionsDisabled={actionsDisabled}
        onDispatch={["SUPPLIER", "DISTRIBUTION_CENTRE"].includes(session.role) ? id => chooseTask("Dispatch", null, id) : null}/>}
    </>}
  </section>}
  {session && <Member4Workspace key={session.address} session={session} lotLink={lotLink} onWithdrawalChange={() => setRevision(value => value + 1)}/>}
  </>;
}
