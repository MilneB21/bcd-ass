// Keep these values aligned with CustodyLedger.TransferStatus.
const IN_TRANSIT = 0n;
const DISPUTED = 2n;

export function canReportException({ address, role }, transfer, overdue) {
  const wallet = address.toLowerCase();
  return overdue && transfer.status === IN_TRANSIT && (
    role === "QUALITY_OFFICER" ||
    [transfer.from, transfer.to, transfer.transporter].some(party => party.toLowerCase() === wallet)
  );
}

export function getTransferAction({ address, role }, transfer) {
  const wallet = address.toLowerCase();

  // The contract checks the transfer parties as well as the transfer status.
  if (transfer.status === IN_TRANSIT && wallet === transfer.to.toLowerCase()) return "Receive";
  if (transfer.status === DISPUTED && (wallet === transfer.from.toLowerCase() || role === "QUALITY_OFFICER")) {
    return "Resolve dispute";
  }
  return null;
}
