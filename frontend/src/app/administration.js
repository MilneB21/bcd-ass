import { useEffect, useState } from "react";
import { isAddress, ZeroAddress } from "ethers";
import deployment from "../abi/deployment.json";

export const administrationActions = ["Register organisation", "Assign role", "Revoke access", "Register product"];

const roleEntries = Object.entries(deployment.roles);
const roleNames = new Map(roleEntries.map(([name, hash]) => [hash, name]));
const roleLabel = role => role.replaceAll("_", " ");
const errorMessages = {
  AlreadyRegistered: "This wallet already has an organisation. Use Assign role to update or reactivate it.",
  NotRegistered: "Register this organisation before changing its role.",
  CannotRemoveOwnAdmin: "Your current administrator account must keep its administrator role.",
  AccessControlUnauthorizedAccount: "The connected wallet does not have administrator access.",
};

async function readRecords(session) {
    const [addresses, count] = await Promise.all([session.access.getOrganisationAccounts(), session.batch.productCount()]);
    const [orgs, catalogue] = await Promise.all([
      Promise.all(addresses.map(async address => {
        const [org, active] = await Promise.all([session.access.getOrganisation(address), session.access.isActive(address)]);
        return { address, name: org.name, location: org.location, role: roleNames.get(org.role) || "UNKNOWN", roleId: org.role, active };
      })),
      Promise.all(Array.from({ length: Number(count) }, (_, index) => session.batch.getProduct(index + 1))),
    ]);
    return { orgs, catalogue: catalogue.map(product => ({ id: String(product.id), name: product.name, unit: product.unit })) };
  }


export default function Administration({ session, initialAction, onBusyChange }) {
  const [organisations, setOrganisations] = useState([]);
  const [products, setProducts] = useState([]);
  const action = administrationActions.includes(initialAction) ? initialAction : administrationActions[0];
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [hash, setHash] = useState("");
  const [error, setError] = useState("");


  useEffect(() => {
    let cancelled = false;
    if (session.role !== "ADMIN") return;
    readRecords(session).then(({ orgs, catalogue }) => {
      if (!cancelled) { setOrganisations(orgs); setProducts(catalogue); }
    }).catch(err => {
      if (!cancelled) setError(err.shortMessage || err.message);
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [session]);

  useEffect(() => {
    onBusyChange(busy);
    return () => onBusyChange(false);
  }, [busy, onBusyChange]);

  async function refresh() {
    setLoading(true); setError("");
    try {
      const { orgs, catalogue } = await readRecords(session);
      setOrganisations(orgs); setProducts(catalogue);
    } catch (err) { setError(err.shortMessage || err.message); }
    finally { setLoading(false); }
  }

  async function submit(event) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true); setMessage(""); setError(""); setHash("");
    let confirmed = false;
    try {
      if (session.role !== "ADMIN" || !await session.access.hasRole(deployment.roles.ADMIN, session.address)) {
        throw new Error("Connect an active administrator account to manage organisations and products.");
      }
      if (action !== "Register product" && (!isAddress(values.account) || values.account === ZeroAddress)) {
        throw new Error("Enter a valid organisation wallet address.");
      }
      setMessage("Waiting for approval in MetaMask…");
      let transaction;
      if (action === "Register organisation") {
        if (!values.name.trim() || !values.location.trim()) throw new Error("Enter the organisation name and location.");
        transaction = await session.access.registerOrganisation(values.account, values.name.trim(), values.location.trim(), deployment.roles[values.role]);
      }
      if (action === "Assign role") transaction = await session.access.assignRole(values.account, deployment.roles[values.role]);
      if (action === "Revoke access") {
        const organisation = organisations.find(org => org.address.toLowerCase() === values.account.toLowerCase());
        if (!organisation) throw new Error("Select a registered organisation.");
        transaction = await session.access.revokeRole(organisation.roleId, values.account);
      }
      if (action === "Register product") {
        if (!values.name.trim() || !values.unit.trim()) throw new Error("Enter the ingredient name and unit.");
        transaction = await session.batch.registerProduct(values.name.trim(), values.unit.trim());
      }
      setHash(transaction.hash);
      setMessage("Submitted. Waiting for blockchain confirmation…");
      const receipt = await transaction.wait();
      if (!receipt || receipt.status !== 1) throw new Error("The transaction was not confirmed.");
      confirmed = true;
      setMessage(`${action} confirmed in block ${receipt.blockNumber}.`);
      const { orgs, catalogue } = await readRecords(session);
      setOrganisations(orgs); setProducts(catalogue);
    } catch (err) {
      const contractError = err.revert?.name;
      setError(confirmed ? "Transaction confirmed. Refresh the records to load the updated list." : err.code === "ACTION_REJECTED" ? "Wallet request declined." : errorMessages[contractError] || err.shortMessage || err.message);
      if (!confirmed) setMessage("");
    } finally { setBusy(false); }
  }

  if (session.role !== "ADMIN") return null;
  return <div className="admin-workspace">
    <section className="panel wallet">
      <div className="section-head"><div><h2>{action}</h2><p>Manage access and ingredient types using your administrator wallet.</p></div></div>

      <form key={action} aria-label={action} onSubmit={submit}><fieldset disabled={busy}>
        {action === "Register organisation" && <>
          <label>Organisation wallet<input name="account" placeholder="0x…" required/></label>
          <label>Organisation name<input name="name" required/></label>
          <label>Location<input name="location" required/></label>
        </>}
        {["Assign role", "Revoke access"].includes(action) && <label>Registered organisation<select name="account" required>
          <option value="">Select an organisation</option>
          {organisations.filter(org => action !== "Revoke access" || (org.active && org.address.toLowerCase() !== session.address.toLowerCase())).map(org => <option key={org.address} value={org.address}>{org.name} · {roleLabel(org.role)}{org.active ? "" : " · Inactive"}</option>)}
        </select></label>}
        {["Register organisation", "Assign role"].includes(action) && <label>Access role<select name="role" defaultValue="SUPPLIER">{roleEntries.map(([name]) => <option key={name} value={name}>{roleLabel(name)}</option>)}</select></label>}
        {action === "Assign role" && <p className="context">Assigning the current role reactivates an inactive organisation.</p>}
        {action === "Revoke access" && <p className="context">This removes the organisation’s active role. Its registration and historical records stay visible.</p>}
        {action === "Register product" && <>
          <label>Ingredient name<input name="name" required placeholder="Chicken fillet"/></label>
          <label>Stock unit<input name="unit" required placeholder="case or kg"/></label>
        </>}
        <button>{busy ? "Working…" : action}</button>
      </fieldset></form>
      {message && <p role="status" className="notice">{message}</p>}
      {error && <p role="alert" className="notice error">{error}</p>}
      {hash && <p className="wrap">Transaction <code>{hash}</code></p>}
    </section>
    <section className="panel"><div className="section-head"><div><h2>Registered organisations</h2><p>{organisations.length} organisations · {products.length} ingredient types</p></div><button className="secondary" disabled={busy || loading} onClick={refresh}>{loading ? "Loading…" : "Refresh records"}</button></div>
      <div className="table-wrap"><table><thead><tr><th>Organisation</th><th>Wallet</th><th>Role</th><th>Access</th></tr></thead><tbody>
        {organisations.map(org => <tr key={org.address}><td><strong>{org.name}</strong><small>{org.location}</small></td><td><code>{org.address}</code></td><td>{roleLabel(org.role)}</td><td><span className={`pill ${org.active ? "received" : "disputed"}`}>{org.active ? "Active" : "Inactive"}</span></td></tr>)}
      </tbody></table></div>
    </section>
    <section className="panel"><h2>Ingredient catalogue</h2><div className="table-wrap"><table><thead><tr><th>Product ID</th><th>Ingredient</th><th>Unit</th></tr></thead><tbody>
      {products.map(product => <tr key={product.id}><td>{product.id}</td><td>{product.name}</td><td>{product.unit}</td></tr>)}
    </tbody></table></div></section>
  </div>;
}
