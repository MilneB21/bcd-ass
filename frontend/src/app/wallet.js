import { useEffect, useRef, useState } from "react";
import { isHexString, ZeroAddress, ZeroHash, isAddress } from "ethers";
import { readTrace, TraceResults } from "./chain-trace";
import { rememberBatchLot } from "./batch-lookup";
import { workspaceFor } from "./role-workspace";

const time = date => Math.floor(new Date(date).getTime()/1000);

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

function walletError(error, session) {
  if (error.code === "ACTION_REJECTED" || Number(error.code) === 4001) return "Wallet request declined.";
  const data = error.data || error.info?.error?.data?.data || error.info?.error?.data;
  let decoded = error.revert;
  for (const contract of [session.ledger, session.batch, session.access]) {
    if (decoded) break;
    try { decoded = contract.interface.parseError(data); } catch { /* Try the other contract's errors. */ }
  }
  const args = Array.from(decoded?.args || []);
  const messages = {
    BatchNotFound: `Batch #${args[0]} does not exist. Use the on-chain batch ID shown in Batches.`,
    TransferNotFound: `Transfer #${args[0]} does not exist. Check the transfer ID in Shipments.`,
    InsufficientBalance: `Insufficient stock. Available ${args[0]}, requested ${args[1]}.`,
    InvalidDeadline: "Choose an expected delivery time in the future.",
    WrongStatus: `This shipment is ${["In transit", "Received", "Disputed", "Resolved"][Number(args[0])] || "in a different state"}. The selected operation is unavailable in its current state.`,
    NotReceiver: "Switch to the wallet of this shipment's recipient to record receipt.",
    NotSenderOrQualityOfficer: "Switch to the shipment's sender or a quality officer to resolve this dispute.",
    NotTransporter: "Only the assigned transporter can update this shipment's progress.",
    InvalidRoute: "Choose a registered distribution centre for supplier deliveries, or a restaurant for distribution centre deliveries.",
    BatchNotActive: "This batch is on hold or withdrawn. Check its current status before continuing.",
    NotOverdue: "Delayed and missing reports are available after the expected delivery time has passed.",
  };
  return messages[decoded?.name] || error.shortMessage || error.message;
}

export default function Wallet({ session, initialTask, onBusyChange }) {
  const actions = workspaceFor(session.role).actions;
  const [message,setMessage] = useState("");
  const [result,setResult] = useState(null);
  const [hash,setHash] = useState("");
  const [busy,setBusy] = useState(false);
  const [pendingSync, setPendingSync] = useState(null);
  const task = initialTask && actions.includes(initialTask) ? initialTask : actions[0];
  const [catalogue, setCatalogue] = useState([]);
  const [catalogueError, setCatalogueError] = useState("");
  const version = useRef(0);
  useEffect(() => () => { version.current++; }, []);
  useEffect(() => {
    onBusyChange?.(busy || Boolean(pendingSync));
    return () => onBusyChange?.(false);
  }, [busy, pendingSync, onBusyChange]);
  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const count = Number(await session.batch.productCount());
        const entries = await Promise.all(Array.from({ length: count }, (_, index) => session.batch.getProduct(index + 1)));
        if (!cancelled) setCatalogue(entries.map(product => ({ id: String(product.id), name: product.name, unit: product.unit })));
      } catch (error) {
        if (!cancelled) setCatalogueError(error.shortMessage || error.message);
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [session]);
  async function run(e) {
    e.preventDefault();
    const f=Object.fromEntries(new FormData(e.currentTarget));
    const token=version.current;
    const current=()=>token===version.current;
    setBusy(true); setHash(""); setResult(null); setMessage("");
    try {
      if (!actions.includes(task)) throw new Error("This operation is unavailable for the connected role.");
      if (task==="Trace batch") {
        const trace = await readTrace(session.batch, session.ledger, f.lot.trim().toUpperCase());
        if (current()) setResult(trace);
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
      const transferId = transfer?.id.toString();
      if (task === "Resolve dispute") {
        const status = Number(transfer.status);
        if (status === 0) throw new Error(`Transfer #${transferId} is still in transit. The recipient must record a receipt shortfall before a dispute can be resolved.`);
        if (status === 1) throw new Error(`Transfer #${transferId} was received in full. There is no receipt dispute to resolve.`);
        if (status === 3) throw new Error(`Transfer #${transferId} has already been resolved. View the saved correction in Shipments.`);
        if (session.role !== "QUALITY_OFFICER" && transfer.from.toLowerCase() !== session.address.toLowerCase()) {
          throw new Error("Only this shipment's sender or a quality officer can resolve its dispute.");
        }
      }
      if (task === "Receive") {
        if (Number(transfer.status) !== 0) throw new Error(`Transfer #${transferId} already has a recorded receipt. View its status in Shipments.`);
        if (transfer.to.toLowerCase() !== session.address.toLowerCase()) throw new Error("Switch to the wallet of this shipment's recipient to record receipt.");
      }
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
        if(!isAddress(f.to)) throw new Error("Enter the recipient wallet address.");
        const transporter = f.transporter.trim() || ZeroAddress;
        if (!isAddress(transporter)) throw new Error("Enter a valid transporter wallet address.");
        tx = await session.ledger.createTransfer(f.id, f.to.trim(), f.qty, time(f.deadline), f.digest.trim() || ZeroHash, transporter);
      }
      if(task==="Receive") {
        const counted=BigInt(f.qty);
        if(counted>transfer.quantitySent) throw new Error("Received count exceeds the dispatch quantity.");
        if(counted<transfer.quantitySent && !f.reason.trim()) throw new Error("Explain the quantity difference.");
        tx=counted===transfer.quantitySent ? await session.ledger.confirmReceipt(f.id) : await session.ledger.disputeReceipt(f.id,counted,f.reason.trim());
      }
      if (task === "Record usage") {
        tx = await session.ledger.recordUsage(f.id, f.qty, f.note.trim());
      }
      if (task === "Report exception") {
        if (!f.reason.trim()) throw new Error("Enter a reason for the shipment exception.");
        tx = await session.ledger.flagException(f.id, f.exception, f.reason.trim());
      }
      if (task === "Update shipment") {
        tx = await session.ledger.updateShipmentStatus(f.id, f.stage, f.note.trim());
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
      if (transferAction) {
        const sync = { lotCode, action: transferAction, txHash: receipt.hash, transferId };
        if (current()) {
          setPendingSync(sync);
          setMessage("Verifying the transfer receipt and updating MySQL…");
        }
        const saved = await postJson(transferUrl(lotCode), sync);
        if (current()) showSavedTransfer(lotCode, saved);
      } else if (current()) {
        setMessage(`${task} confirmed on Hardhat in block ${receipt.blockNumber}.`);
      }
    } catch(err) { if(current()) setMessage(walletError(err, session)); }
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
  return <><section className="panel wallet"><h2>{task}</h2>
    <p>Trace a batch or sign a transaction using your connected wallet.</p>
    <div className="wallet-id"><strong>{session.org || "Reader"} · {session.role.replaceAll("_", " ")}</strong><code>{session.address}</code></div>

      {catalogueError && task === "Register batch" && <p className="notice error" role="alert">Ingredient catalogue could not be loaded. {catalogueError}</p>}
      <form key={task} aria-label={task} onSubmit={run}><fieldset disabled={busy || Boolean(pendingSync)}>
        {["Register batch","Trace batch"].includes(task) && <label>Lot code<input name="lot" required defaultValue={task==="Trace batch"?"CHK-2026-0003":""}/></label>}
        {task==="Register batch" && <><label>Product<select name="product" required><option value="">Select an ingredient</option>{catalogue.map(product => <option key={product.id} value={product.id}>{product.name} · {product.unit}</option>)}</select></label><div className="row"><label>Production date<input type="date" name="produced" required/></label><label>Expiry date<input name="expires" type="date" required/></label></div></>}
        {["Dispatch", "Record usage"].includes(task) && <label>Batch ID<input name="id" type="number" min="1" required/></label>}
        {task==="Dispatch" && <><label>Recipient wallet<input name="to" required/></label><label>Transporter wallet (optional)<input name="transporter"/></label><label>Expected delivery<input type="datetime-local" name="deadline" required/></label></>}
        {["Receive", "Update shipment", "Resolve dispute", "Report exception"].includes(task) && <label>Transfer ID<input name="id" type="number" min="1" required/></label>}
        {["Register batch", "Dispatch", "Receive", "Record usage"].includes(task) && <label>{task==="Receive"?"Actual received quantity":"Quantity"}<input name="qty" type="number" min={task==="Receive"?0:1} step="1" required/></label>}
        {task==="Dispatch" && <label>Delivery note SHA-256 (optional)<input name="digest" placeholder="0x…"/></label>}
        {task==="Receive" && <label>Reason if short<input name="reason"/></label>}
        {task === "Update shipment" && <>
          <label>Shipment stage<select name="stage"><option value="1">Picked up</option><option value="2">On the way</option><option value="3">Arrived</option></select></label>
          <label>Note (optional)<input name="note"/></label>
        </>}
        {task === "Record usage" && <label>Usage note<input name="note" placeholder="Ingredients used in meal preparation"/></label>}
        {task === "Report exception" && <>
          <label>Exception type<select name="exception"><option value="0">Delayed</option><option value="1">Missing</option><option value="2">Damaged</option><option value="3">Temperature breach</option><option value="4">Other</option></select></label>
          <label>Reason<input name="reason" required/></label>
          <p className="context">Report an exception for a shipment involving your organisation. Delayed and missing reports require an overdue delivery.</p>
        </>}
        {task === "Resolve dispute" && <>
          {session.role === "QUALITY_OFFICER" && <label>Accepted quantity (leave blank to use the reported quantity)<input name="accepted" type="number" min="0" step="1"/></label>}
          <label>Reason<input name="reason" required/></label>
        </>}
        <button>{busy?"Working…":task==="Trace batch"?"Look up batch":"Review in MetaMask"}</button>
      </fieldset></form>
    {message && <p role="status" className="notice">{message}</p>}
    {pendingSync && <button type="button" className="secondary" disabled={busy} onClick={retryTransferSync}>Retry MySQL sync</button>}
    {hash && <p className="wrap">Transaction <code>{hash}</code></p>}
    {result && <TraceResults trace={result}/>}
  </section>
  </>;
}
