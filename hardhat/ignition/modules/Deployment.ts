import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";
import { DEMO_ORGS, PRODUCTS, ROLES } from "../../utils/constants";

/**
 * Shared Group 7 deployment (Member 1 core, Member 4 evidence/withdrawal).
 *
 *   npx hardhat node          (terminal 1)
 *   npm run deploy            (terminal 2)
 *
 * 1. Deploys the three core contracts, EvidenceRegistry and WithdrawalManager.
 * 2. Registers the demo organisations (Hardhat accounts #1-#7) with their roles.
 * 3. Registers WithdrawalManager as a contract quality officer so its updates
 *    to BatchRegistry are atomic with notice creation.
 * 4. Registers the product catalogue (product ids 1-4).
 */
const DeploymentModule = buildModule("DeploymentModule", (m) => {
  const admin = m.getAccount(0);

  const accessRegistry = m.contract("AccessRegistry", [admin]);
  const batchRegistry = m.contract("BatchRegistry", [accessRegistry]);
  const custodyLedger = m.contract("CustodyLedger", [accessRegistry, batchRegistry]);

  // Roles for the demo wallets
  for (const org of DEMO_ORGS) {
    m.call(
      accessRegistry,
      "registerOrganisation",
      [m.getAccount(org.accountIndex), org.name, org.location, org.role],
      { id: `register${org.key}` }
    );
  }

  // Product catalogue - chained with `after` so ids are always assigned in this order
  let previous: ReturnType<typeof m.call> | undefined;
  PRODUCTS.forEach((product, i) => {
    previous = m.call(batchRegistry, "registerProduct", [product.name, product.unit], {
      id: `registerProduct${i + 1}`,
      after: previous ? [previous] : [],
    });
  });

  const evidenceRegistry = m.contract("EvidenceRegistry", [accessRegistry, batchRegistry]);
  const withdrawalManager = m.contract("WithdrawalManager", [accessRegistry, batchRegistry, custodyLedger]);
  // The manager may atomically change a batch's status, but callers of its
  // privileged functions must still hold their own QUALITY_OFFICER role.
  m.call(accessRegistry, "registerOrganisation",
    [withdrawalManager, "WithdrawalManager", "Smart contract", ROLES.QUALITY_OFFICER],
    { id: "registerWithdrawalManager" });

  return { accessRegistry, batchRegistry, custodyLedger, evidenceRegistry, withdrawalManager };
});

export default DeploymentModule;
