export const organisations = {
  supplier: "Johor Poultry Supply",
  centre: "Shah Alam DC",
  restaurantA: "Bukit Jalil Restaurant",
  restaurantB: "Puchong Restaurant",
  quality: "Quality office",
};
export const products = { "Chicken fillet": "cases", "Beef patty": "cases", Lettuce: "kg", "Cheese slice": "cases" };
export const storageKey = "fieldlog-member3-v2";
export const seed = {
  batches: [
    { id: "CHK-2026-0003", product: "Chicken fillet", quantity: 100, produced: "2026-11-26", expires: "2027-02-26" },
    { id: "CHK-2026-0008", product: "Chicken fillet", quantity: 140, produced: "2026-11-26", expires: "2027-02-26" },
    { id: "BEEF-2026-0002", product: "Beef patty", quantity: 72, produced: "2026-11-25", expires: "2027-02-25" },
    { id: "LET-2026-0003", product: "Lettuce", quantity: 45, produced: "2026-11-27", expires: "2026-12-05" },
  ],
  transfers: [
    { id: "T-001", batch: "CHK-2026-0003", from: "supplier", to: "centre", sent: 100, received: 100, status: "Received", deadline: "2026-11-27T09:00:00Z", created: "2026-11-26T09:00:00Z" },
    { id: "T-002", batch: "CHK-2026-0003", from: "centre", to: "restaurantB", sent: 40, status: "In transit", deadline: "2026-11-28T08:00:00Z", created: "2026-11-27T09:00:00Z" },
    { id: "T-003", batch: "CHK-2026-0003", from: "centre", to: "restaurantA", sent: 60, received: 60, status: "Received", deadline: "2026-11-28T08:00:00Z", created: "2026-11-27T10:00:00Z" },
    { id: "T-004", batch: "CHK-2026-0008", from: "supplier", to: "centre", sent: 100, received: 100, status: "Received", deadline: "2026-11-28T08:00:00Z" },
    { id: "T-005", batch: "CHK-2026-0008", from: "supplier", to: "centre", sent: 20, status: "In transit", deadline: "2027-01-15T08:00:00Z" },
    { id: "T-006", batch: "CHK-2026-0008", from: "centre", to: "restaurantA", sent: 20, status: "In transit", deadline: "2027-01-15T08:00:00Z" },
    { id: "T-007", batch: "CHK-2026-0008", from: "centre", to: "restaurantB", sent: 15, received: 13, status: "Disputed", reason: "2 cases missing", deadline: "2026-11-28T08:00:00Z" },
  ],
};

export function balance(data, batch, actor) {
  let stock = actor === "supplier" ? batch.quantity : 0;
  for (const t of data.transfers.filter(t => t.batch === batch.id)) {
    if (t.from === actor) stock -= t.sent;
    if (t.to === actor && ["Received", "Resolved"].includes(t.status)) stock += t.received;
  }
  return stock;
}

export function applyAction(data, action, actor, f) {
  const requireValue = (condition, message) => { if (!condition) throw new Error(message); };
  const batch = data.batches.find(b => b.id === f.batch);
  const qty = Number(f.quantity);
  const whole = Number.isSafeInteger(qty);
  if (action === "Register batch") {
    const id = f.lot.trim().toUpperCase();
    requireValue(actor === "supplier" && id && !data.batches.some(b => b.id === id), "Use a unique lot code as the supplier.");
    requireValue(whole && qty > 0 && Object.hasOwn(products, f.product), "Choose a product and enter a positive whole quantity.");
    const today = new Date().toLocaleDateString("en-CA");
    requireValue(f.produced && f.produced <= today && f.expires > today && f.expires > f.produced, "Check the production and expiry dates.");
    return { ...data, batches: [{id, product:f.product, quantity:qty, produced:f.produced, expires:f.expires}, ...data.batches] };
  }
  requireValue(batch, "Choose a registered batch.");
  if (action === "Dispatch") {
    const route = actor === "supplier" ? ["centre"] : actor === "centre" ? ["restaurantA","restaurantB"] : [];
    requireValue(route.includes(f.to), "This dispatch is unavailable for the selected batch or organisation.");
    requireValue(whole && qty > 0 && qty <= balance(data, batch, actor), "Quantity exceeds available stock or is not a positive whole number.");
    requireValue(Date.parse(f.deadline) > Date.now(), "Choose a future delivery deadline.");
    const t = {id:"T-" + String(data.transfers.length + 1).padStart(3,"0"), batch:batch.id, from:actor, to:f.to, sent:qty, status:"In transit", created:new Date().toISOString(), deadline:new Date(f.deadline).toISOString()};
    return {...data, transfers:[...data.transfers,t]};
  }
  if (action === "Receive" || action === "Resolve dispute") {
    const t = data.transfers.find(t => t.id === f.transfer && t.batch === batch.id);
    requireValue(t, "Select a shipment.");
    let updated;
    if (action === "Receive") {
      requireValue(actor === t.to && t.status === "In transit", "Only the receiving organisation can sign this receipt.");
      requireValue(whole && qty >= 0 && qty <= t.sent, "Enter the count received, up to the dispatched quantity.");
      requireValue(qty === t.sent || f.reason?.trim(), "Explain the shortfall.");
      updated = {...t, received:qty, status:qty === t.sent ? "Received" : "Disputed", reason:f.reason?.trim(), receivedAt:new Date().toISOString()};
    } else {
      requireValue((actor === t.from || actor === "quality") && t.status === "Disputed" && f.reason?.trim(), "The sender or quality officer must give a reason for the correction.");
      updated = {...t, status:"Resolved", correction:f.reason.trim(), resolvedAt:new Date().toISOString()};
    }
    return {...data, transfers:data.transfers.map(v => v.id === t.id ? updated : v)};
  }
  throw new Error("Unknown demo action.");
}
