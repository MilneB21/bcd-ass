import { Contract } from "ethers";
import deployment from "../abi/deployment.json";
import withdrawalAbi from "../abi/withdrawalManager.json";
import { getTransferAction } from "./transfer-action.mjs";

const withdrawalAddress = process.env.NEXT_PUBLIC_WITHDRAWAL_MANAGER_ADDRESS || deployment.contracts.WithdrawalManager;

export function withdrawalContract(runner) {
  return new Contract(withdrawalAddress, withdrawalAbi.abi, runner);
}

export async function readDispatchStock(session, batchId) {
  const [batch, balance] = await Promise.all([
    session.batch.getBatch(batchId),
    session.ledger.balanceOf(batchId, session.address),
  ]);
  const product = await session.batch.getProduct(batch.productId);
  return { batch, balance, unit: product.unit };
}

export async function readDispatchRecipients(session) {
  const roles = deployment.roles;
  const recipientRole = session.role === "SUPPLIER" ? roles.DISTRIBUTION_CENTRE : roles.RESTAURANT;
  const accounts = await session.access.getOrganisationAccounts();
  const results = await Promise.all(accounts.map(async address => {
    const [org, active] = await Promise.all([session.access.getOrganisation(address), session.access.isActive(address)]);
    return active && org.role === recipientRole ? { address, name: org.name } : null;
  }));
  return results.filter(Boolean);
}

export async function readWalletTasks(session) {
  const { address, ledger, batch } = session;
  const [incoming, outgoing] = await Promise.all([
    ledger.getIncomingTransfers(address), ledger.getOutgoingTransfers(address),
  ]);
  const tasks = await Promise.all([...new Set([...incoming, ...outgoing])].map(async id => {
    const transfer = await ledger.getTransfer(id);
    const action = getTransferAction(session, transfer);
    if (!action) return null;
    const [record, overdue] = await Promise.all([
      batch.getBatch(transfer.batchId),
      action === "Receive" && ledger.isOverdue(id),
    ]);
    return { label: action, lot: record.lotCode, section: `transfer-${id}`, detail: `Transfer #${id}${overdue ? " · Overdue" : ""}` };
  }));

  if (session.role === "RESTAURANT") {
    const withdrawal = withdrawalContract(batch.runner);
    // Indexed notices find this wallet's withdrawals even when its stock is still in transit.
    const notices = await withdrawal.queryFilter(withdrawal.filters.RestaurantNotified(null, address));
    const pending = await Promise.all(notices.map(async ({ args }) => {
      const id = args.withdrawalId;
      const [notice, acknowledgement] = await Promise.all([withdrawal.getWithdrawal(id), withdrawal.acknowledgedAt(id, address)]);
      if (notice.closedAt !== 0n || acknowledgement !== 0n) return null;
      const record = await batch.getBatch(notice.batchId);
      return { label: "Acknowledge withdrawal", lot: record.lotCode, section: "withdrawals", detail: `Withdrawal #${id}` };
    }));
    tasks.unshift(...pending);
  }
  return tasks.filter(Boolean);
}
