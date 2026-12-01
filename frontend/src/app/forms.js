import { useEffect, useRef, useState } from "react";
import { balance, organisations, products } from "./ledger";

export function Dialog({ title, close, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} onCancel={close} aria-label={title}><div className="dialog-head"><h2>{title}</h2><button type="button" className="icon" aria-label="Close" onClick={close}>×</button></div>{children}</dialog>;
}

export function ActionForm({ action, data, actor, preset, save, close }) {
  const [batchId,setBatchId] = useState(preset.batch || data.batches[0]?.id);
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const batch = data.batches.find(b => b.id === batchId);
  function submit(e) {
    e.preventDefault();
    const fields = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    try {
      save(action, {...fields, batch:batchId, transfer:preset.transfer});
      close();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return <Dialog title={action} close={close}><form onSubmit={submit}>
    <p className="context">Browser demo · {organisations[actor]}</p>
    {action === "Register batch" ? <>
      <label>Lot code<input name="lot" required placeholder="CHK-2026-0004" maxLength={60}/></label>
      <label>Product<select name="product">{Object.entries(products).map(([p,u]) => <option key={p} value={p}>{p} ({u})</option>)}</select></label>
      <label>Quantity<input name="quantity" type="number" min="1" step="1" required/></label>
      <div className="row"><label>Production date<input type="date" name="produced" required/></label><label>Expiry date<input type="date" name="expires" required/></label></div>
    </> : <label>Batch<select value={batchId} disabled={Boolean(preset.batch)} onChange={e=>setBatchId(e.target.value)}>{data.batches.map(b=><option key={b.id}>{b.id}</option>)}</select></label>}
    {action === "Dispatch" && <>
      <label>Destination<select name="to">{(actor==="supplier"?["centre"]:["restaurantA","restaurantB"]).map(o=><option value={o} key={o}>{organisations[o]}</option>)}</select></label>
      <label>Quantity · {balance(data,batch,actor)} {products[batch.product]} available<input type="number" name="quantity" min="1" step="1" required/></label>
      <label>Expected delivery (local time)<input type="datetime-local" name="deadline" required/></label>
    </>}
    {action === "Receive" && <><label>Actual quantity · {preset.sent} dispatched<input name="quantity" type="number" min="0" max={preset.sent} defaultValue={preset.sent} required/></label><label>Reason if short<input name="reason"/></label></>}
    {action === "Resolve dispute" && <p>Credit the reported {preset.received} units to the receiver.</p>}
    {action === "Resolve dispute" && <label>Reason<textarea name="reason" required/></label>}
    {error && <p role="alert" className="error">{error}</p>}
    <div className="form-actions"><button className="secondary" type="button" onClick={close}>Cancel</button><button disabled={busy}>{busy?"Saving…":action}</button></div>
  </form></Dialog>;
}
