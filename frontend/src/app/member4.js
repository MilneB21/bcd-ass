"use client";

import { useEffect, useMemo, useState } from "react";
import { Contract } from "ethers";
import evidenceAbi from "../abi/evidenceRegistry.json";
import deployment from "../abi/deployment.json";
import { withdrawalContract } from "./wallet-workflow";

const evidenceAddress = process.env.NEXT_PUBLIC_EVIDENCE_REGISTRY_ADDRESS || deployment.contracts.EvidenceRegistry;
const names = new Map(deployment.accounts.map((account) => [account.address.toLowerCase(), account.name]));
const evidenceContributors = new Set(["SUPPLIER", "TRANSPORTER", "DISTRIBUTION_CENTRE", "RESTAURANT", "QUALITY_OFFICER"]);

function nameFor(wallet) { return names.get(wallet.toLowerCase()) || wallet; }
function lotCode(value) {
  const code = value.trim().toUpperCase();
  if (!/^[A-Z0-9]+-[0-9]{4}-[0-9]{4}$/.test(code)) throw new Error("Use a lot code such as CHK-2026-0006.");
  return code;
}
function dateTime(seconds) { return seconds ? new Date(Number(seconds) * 1000).toLocaleString() : "—"; }
function errorText(error) { return error.code === "ACTION_REJECTED" ? "Wallet request declined." : error.shortMessage || error.message; }
async function apiJson(url, options) {
  const response = await fetch(url, { cache: "no-store", ...options });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || "Request failed.");
  return payload;
}
async function sendJson(url, payload) {
  return apiJson(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
}
async function batchIdFor(session, code) {
  const batchId = await session.batch.getBatchIdByLotCode(code);
  if (batchId === 0n) throw new Error("Register this lot on the current Hardhat chain first.");
  return batchId;
}

export default function Member4Workspace({ session, section, initialLot, onBusyChange }) {
  const contracts = useMemo(() => ({
    evidence: new Contract(evidenceAddress, evidenceAbi.abi, session.batch.runner),
    withdrawal: withdrawalContract(session.batch.runner),
  }), [session]);

  return <div className="member4-workspace">
    <div className="section-head"><div>
      <h2>{section === "Evidence" ? "Quality evidence" : "Batch holds and withdrawals"}</h2>
      <p>{section === "Evidence" ? "Register and verify certificates, inspections and delivery documents." : "Review batch status, withdrawal notices and restaurant acknowledgements."}</p>
    </div></div>
    {section === "Evidence" && <EvidencePanel session={session} initialLot={initialLot} onBusyChange={onBusyChange} contract={contracts.evidence}/>}
    {section === "Withdrawals" && <WithdrawalPanel session={session} initialLot={initialLot} onBusyChange={onBusyChange} contract={contracts.withdrawal}/>}
  </div>;
}

function EvidencePanel({ session, contract, initialLot, onBusyChange }) {
  const [lot, setLot] = useState(initialLot || "CHK-2026-0001");
  const [file, setFile] = useState(null);
  const [evidenceType, setEvidenceType] = useState("Halal certificate");
  const [mode, setMode] = useState("Document");
  const [temperature, setTemperature] = useState("4.5");
  const [passed, setPassed] = useState(true);
  const [documentId, setDocumentId] = useState("");
  const [verificationKind, setVerificationKind] = useState("Document");
  const [verifyFile, setVerifyFile] = useState(null);
  const [verified, setVerified] = useState(null);
  const [records, setRecords] = useState([]);
  const [message, setMessage] = useState("");
  const [txHash, setTxHash] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingSync, setPendingSync] = useState(null);
  const [initialLoading, setInitialLoading] = useState(Boolean(initialLot));
  useEffect(() => {
    onBusyChange(busy || Boolean(pendingSync));
    return () => onBusyChange(false);
  }, [busy, pendingSync, onBusyChange]);
  const canRegister = evidenceContributors.has(session.role);

  const evidenceUrl = (code) => `/api/batches/${encodeURIComponent(code)}/evidence`;
  const syncUrl = (code) => `${evidenceUrl(code)}/confirm`;

  useEffect(() => {
    if (!initialLot) return;
    const controller = new AbortController();
    apiJson(`/api/batches/${encodeURIComponent(initialLot)}/evidence/confirm`, { signal: controller.signal }).then(
      result => { if (!controller.signal.aborted) setRecords(result.records || []); },
      error => { if (!controller.signal.aborted) setMessage(errorText(error)); },
    ).finally(() => { if (!controller.signal.aborted) setInitialLoading(false); });
    return () => controller.abort();
  }, [initialLot]);

  async function refreshRecords(code) {
    const result = await apiJson(syncUrl(code));
    setRecords(result.records || []);
  }

  async function upload(event) {
    event.preventDefault();
    if (!canRegister) return;
    setBusy(true); setVerified(null); setMessage(""); setTxHash("");
    try {
      const code = lotCode(lot);
      if (!file) throw new Error("Choose a certificate or inspection file.");
      if (!evidenceType.trim()) throw new Error("Enter the type of evidence.");
      const id = await batchIdFor(session, code);
      const form = new FormData();
      form.append("file", file);
      setMessage("Saving the original file and calculating its SHA-256 hash…");
      const saved = await apiJson(evidenceUrl(code), { method: "POST", body: form });
      if (BigInt(saved.batchId) !== id) throw new Error("MySQL and Hardhat refer to different batch IDs.");

      let tx;
      setMessage("Waiting for your MetaMask signature…");
      if (mode === "Document") {
        tx = await contract.registerDocument(id, evidenceType.trim(), saved.dataHash);
      } else {
        const actual = Number(temperature);
        if (!Number.isFinite(actual) || !Number.isInteger(actual * 10) || Math.abs(actual) > 214748364) {
          throw new Error("Enter a temperature in Celsius using at most one decimal place.");
        }
        tx = await contract.recordQualityCheck(id, evidenceType.trim(), Math.round(actual * 10), passed, saved.dataHash);
      }
      setTxHash(tx.hash);
      setMessage("Transaction submitted. Waiting for confirmation…");
      const receipt = await tx.wait();
      if (!receipt || receipt.status !== 1) throw new Error("The evidence registration reverted.");

      const sync = { code, txHash: receipt.hash, kind: mode };
      setPendingSync(sync);
      setMessage("Checking the transaction receipt and updating MySQL…");
      const result = await sendJson(syncUrl(code), { txHash: sync.txHash, kind: sync.kind });
      setPendingSync(null);
      setMessage(`${result.kind} #${result.recordId} registered on Hardhat and confirmed in MySQL.`);
      await refreshRecords(code);
    } catch (error) { setMessage(errorText(error)); }
    finally { setBusy(false); }
  }

  async function retrySync() {
    if (!pendingSync) return;
    setBusy(true);
    try {
      const result = await sendJson(syncUrl(pendingSync.code), { txHash: pendingSync.txHash, kind: pendingSync.kind });
      setPendingSync(null);
      setMessage(`${result.kind} #${result.recordId} confirmed in MySQL.`);
      await refreshRecords(pendingSync.code);
    } catch (error) { setMessage(errorText(error)); }
    finally { setBusy(false); }
  }

  async function verify(event) {
    event.preventDefault();
    setBusy(true); setVerified(null); setMessage("");
    try {
      const code = lotCode(lot);
      if (!verifyFile) throw new Error("Choose the file to verify.");
      const id = BigInt(documentId);
      if (id < 1n) throw new Error("Provide a valid on-chain document ID.");
      const batchId = await batchIdFor(session, code);
      const recorded = verificationKind === "Document"
        ? await contract.getDocument(id) : await contract.getQualityCheck(id);
      if (recorded.batchId !== batchId) throw new Error("This evidence record belongs to a different batch.");
      const form = new FormData();
      form.append("file", verifyFile);
      form.append("dataHash", recorded.sha256Digest);
      const result = await apiJson(evidenceUrl(code), { method: "POST", body: form });
      const onChainMatch = verificationKind === "Document"
        ? await contract.verifyDigest(id, result.actualHash)
        : await contract.verifyQualityCheckDigest(id, result.actualHash);
      setVerified({ onChainMatch, storedEvidenceIntact: result.storedEvidenceIntact, matches: result.matches && onChainMatch });
      setMessage(onChainMatch && result.matches ? "File integrity verified against the registered blockchain digest." : "Mismatch: this file differs from the registered evidence.");
    } catch (error) { setMessage(errorText(error)); }
    finally { setBusy(false); }
  }

  async function list() {
    setBusy(true); setMessage("");
    try { await refreshRecords(lotCode(lot)); }
    catch (error) { setMessage(errorText(error)); }
    finally { setBusy(false); }
  }

  return <section className="member4-panel">
    <div className="section-head"><div><h3>Feature 4 · Quality evidence</h3><p>Original files stay in MySQL; SHA-256 commitments are stored on Hardhat.</p></div></div>
    <label>Ingredient lot code<input value={lot} disabled={busy || initialLoading || Boolean(pendingSync)} onChange={(e) => {
      setLot(e.target.value); setRecords([]); setVerified(null); setMessage(""); setTxHash("");
    }} placeholder="CHK-2026-0006"/></label>
    {initialLoading && <p role="status">Loading confirmed evidence…</p>}
    {canRegister && <form onSubmit={upload}>
      <div className="row"><label>Evidence category<select value={mode} onChange={(e) => setMode(e.target.value)} disabled={busy || Boolean(pendingSync)}>
        <option>Document</option><option>QualityCheck</option>
      </select></label><label>Type or description<input value={evidenceType} onChange={(e) => setEvidenceType(e.target.value)} maxLength={128} required/></label></div>
      {mode === "QualityCheck" && <div className="row"><label>Temperature (°C)<input value={temperature} onChange={(e) => setTemperature(e.target.value)} type="number" step="0.1" required/></label>
        <label>Inspection result<select value={passed ? "pass" : "fail"} onChange={(e) => setPassed(e.target.value === "pass")}><option value="pass">Passed (reported)</option><option value="fail">Failed (reported)</option></select></label></div>}
      <label>Original evidence file<input type="file" onChange={(e) => setFile(e.target.files?.[0] || null)} required/></label>
      <button disabled={busy || initialLoading || Boolean(pendingSync)}>{busy ? "Working…" : "Register evidence with MetaMask"}</button>
    </form>}
    {pendingSync && <button className="secondary" type="button" disabled={busy} onClick={retrySync}>Retry MySQL receipt verification</button>}
    <form onSubmit={verify} className="member4-subform">
      <h3>Verify registered evidence</h3>
      <div className="row"><label>Evidence category<select value={verificationKind} onChange={(e) => setVerificationKind(e.target.value)}><option>Document</option><option>QualityCheck</option></select></label>
        <label>{verificationKind === "Document" ? "Document" : "Quality check"} ID<input type="number" min="1" value={documentId} onChange={(e) => setDocumentId(e.target.value)} required/></label>
        <label>Candidate file<input type="file" onChange={(e) => setVerifyFile(e.target.files?.[0] || null)} required/></label></div>
      <button type="submit" className="secondary" disabled={busy || initialLoading}>Check file integrity</button>
      {verified && <p className={`member4-result ${verified.matches ? "success" : "failure"}`}>{verified.matches ? "Original file matches" : "File integrity check failed"} · On-chain hash {verified.onChainMatch ? "matches" : "differs"}</p>}
    </form>
    <button className="secondary member4-list" type="button" disabled={busy || initialLoading} onClick={list}>List confirmed evidence</button>
    {records.length > 0 && <div className="table-wrap"><table><thead><tr><th>ID</th><th>Kind</th><th>Type</th><th>Registered by</th></tr></thead><tbody>
      {records.map((record) => <tr key={`${record.kind}-${record.recordId}`}><td>{record.recordId}</td><td>{record.kind}</td><td>{record.recordType}</td><td>{nameFor(record.registeredBy)}</td></tr>)}
    </tbody></table></div>}
    {message && <p role="status" className="notice wrap">{message}</p>}
    {txHash && <p className="member4-hash">Transaction: <code>{txHash}</code></p>}
    <p className="member4-caution">A matching hash confirms that the file is unchanged since registration. It does not independently certify the document&apos;s authenticity.</p>
  </section>;
}

async function readWithdrawal(session, contract, code) {
  const batchId = await batchIdFor(session, code);
  const [batch, id] = await Promise.all([session.batch.getBatch(batchId), contract.withdrawalIdByBatch(batchId)]);
  const status = ["Active", "On hold", "Withdrawn"][Number(batch.status)];
  if (id === 0n) return { status, notice: null };
  const [detail, recipients, pending, myAcknowledgement] = await Promise.all([
    contract.getWithdrawal(id), contract.getWithdrawalRecipients(id), contract.getPendingRecipients(id),
    contract.acknowledgedAt(id, session.address),
  ]);
  return { status, notice: {
    id, batchId, reason: detail.reason, issuedAt: detail.issuedAt, closedAt: detail.closedAt,
    recipients, pending, acknowledgedCount: detail.acknowledgedCount,
    isTarget: recipients.some(wallet => wallet.toLowerCase() === session.address.toLowerCase()),
    myAcknowledgement,
  } };
}

function WithdrawalPanel({ session, contract, initialLot, onBusyChange }) {
  const [lot, setLot] = useState(initialLot || "CHK-2026-0001");
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState(null);
  const [batchState, setBatchState] = useState(null);
  const [message, setMessage] = useState("");
  const [txHash, setTxHash] = useState("");
  const [busy, setBusy] = useState(false);
  const [initialLoading, setInitialLoading] = useState(Boolean(initialLot));
  useEffect(() => {
    onBusyChange(busy);
    return () => onBusyChange(false);
  }, [busy, onBusyChange]);
  const isOfficer = session.role === "QUALITY_OFFICER";
  const isRestaurant = session.role === "RESTAURANT";

  useEffect(() => {
    if (!initialLot) return;
    let cancelled = false;
    readWithdrawal(session, contract, initialLot).then(
      result => { if (!cancelled) { setBatchState(result.status); setNotice(result.notice); } },
      error => { if (!cancelled) setMessage(errorText(error)); },
    ).finally(() => { if (!cancelled) setInitialLoading(false); });
    return () => { cancelled = true; };
  }, [initialLot, session, contract]);

  async function loadNotice(code = lotCode(lot)) {
    const result = await readWithdrawal(session, contract, code);
    setBatchState(result.status);
    setNotice(result.notice);
  }

  async function refresh() {
    setBusy(true); setMessage(""); setBatchState(null); setNotice(null); setTxHash("");
    try { await loadNotice(); }
    catch (error) { setMessage(errorText(error)); }
    finally { setBusy(false); }
  }

  function changeLot(event) {
    setLot(event.target.value);
    // The previous lot's notice and reason cannot be reused for the newly entered lot.
    setBatchState(null); setNotice(null); setReason(""); setMessage(""); setTxHash("");
  }

  async function act(kind) {
    setBusy(true); setMessage(""); setTxHash("");
    try {
      const code = lotCode(lot);
      const id = await batchIdFor(session, code);
      if (kind !== "ack" && kind !== "close" && !reason.trim()) throw new Error("Provide a reason for this action.");
      let tx;
      if (kind === "hold") tx = await contract.placeHold(id, reason.trim());
      if (kind === "release") tx = await contract.releaseHold(id, reason.trim());
      if (kind === "issue") tx = await contract.issueWithdrawal(id, reason.trim());
      if (kind === "ack" || kind === "close") {
        const wid = await contract.withdrawalIdByBatch(id);
        if (wid === 0n) throw new Error("No withdrawal notice exists for this lot.");
        tx = kind === "ack" ? await contract.acknowledgeWithdrawal(wid) : await contract.closeWithdrawal(wid);
      }
      setTxHash(tx.hash);
      setMessage("Waiting for blockchain confirmation…");
      const receipt = await tx.wait();
      if (!receipt || receipt.status !== 1) throw new Error("Transaction reverted.");
      await loadNotice(code);
      setMessage(`${kind === "ack" ? "Acknowledgement" : kind === "close" ? "Closure" : kind === "issue" ? "Withdrawal" : kind === "hold" ? "Hold" : "Release"} confirmed in block ${receipt.blockNumber}.`);
    } catch (error) { setMessage(errorText(error)); }
    finally { setBusy(false); }
  }

  return <section className="member4-panel" id="withdrawals">
    <div className="section-head"><div><h3>Feature 5 · Product withdrawals</h3><p>Notices include restaurants with received, disputed and in-transit stock.</p></div></div>
    <div className="row"><label>Ingredient lot code<input value={lot} onChange={changeLot} disabled={busy || initialLoading} placeholder="CHK-2026-0006"/></label>
      <div className="member4-refresh"><button type="button" className="secondary" onClick={refresh} disabled={busy || initialLoading}>Load current status</button></div></div>
    {initialLoading && <p role="status">Loading withdrawal status…</p>}
    {batchState && <p className="notice">Batch status: <strong>{batchState}</strong></p>}
    {isOfficer && <div className="member4-subform">
      <label>Quality officer reason<input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Supplier recall or inspection finding"/></label>
      <div className="member4-buttons"><button type="button" className="secondary" disabled={busy || batchState !== "Active"} onClick={() => act("hold")}>Place hold</button>
        <button type="button" className="secondary" disabled={busy || batchState !== "On hold"} onClick={() => act("release")}>Release hold</button>
        <button type="button" disabled={busy || !batchState || Boolean(notice)} onClick={() => act("issue")}>Issue withdrawal</button></div>
    </div>}
    {notice && <div className="member4-subform">
      <h3>Withdrawal #{String(notice.id)}</h3>
      <p className="context">{notice.reason} · Issued {dateTime(notice.issuedAt)} · {notice.closedAt ? `Closed ${dateTime(notice.closedAt)}` : "Open"}</p>
      <p className="context">Acknowledged {String(notice.acknowledgedCount)} of {notice.recipients.length} restaurants. {notice.pending.length} pending.</p>
      {notice.recipients.length ? <ul className="member4-recipients">{notice.recipients.map((wallet) => <li key={wallet}>
        <span>{nameFor(wallet)}</span><span className={`pill ${notice.pending.some((p) => p.toLowerCase() === wallet.toLowerCase()) ? "disputed" : "received"}`}>
          {notice.pending.some((p) => p.toLowerCase() === wallet.toLowerCase()) ? "Pending" : "Acknowledged"}
        </span>
      </li>)}</ul> : <p className="empty">No restaurants were dispatched this batch before the withdrawal.</p>}
      <div className="member4-buttons">
        {isRestaurant && notice.isTarget && !notice.myAcknowledgement && !notice.closedAt && <button type="button" disabled={busy} onClick={() => act("ack")}>Acknowledge withdrawal</button>}
        {isOfficer && !notice.closedAt && <button type="button" disabled={busy || notice.pending.length > 0} onClick={() => act("close")}>Close withdrawal</button>}
      </div>
    </div>}
    {message && <p role="status" className="notice wrap">{message}</p>}
    {txHash && <p className="member4-hash">Transaction: <code>{txHash}</code></p>}
    <p className="member4-caution">Closing a notice does not reactivate food stock. The Withdrawn batch state is permanent.</p>
  </section>;
}
