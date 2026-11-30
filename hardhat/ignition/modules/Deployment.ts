import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";
import { DEMO_ORGS, PRODUCTS } from "../../utils/constants";

/**
 * Shared Group 7 deployment (owned by Member 1).
 *
 *   npx hardhat node          (terminal 1)
 *   npm run deploy            (terminal 2)
 *
 * 1. Deploys AccessRegistry, BatchRegistry and CustodyLedger.
 * 2. Registers the demo organisations (Hardhat accounts #1-#7) with their roles.
 * 3. Registers the product catalogue (product ids 1-4).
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

  // ---- Member 4: add EvidenceRegistry and WithdrawalManager here, e.g. ----
  // const evidenceRegistry = m.contract("EvidenceRegistry", [accessRegistry, batchRegistry]);
  // const withdrawalManager = m.contract("WithdrawalManager", [accessRegistry, batchRegistry, custodyLedger]);
  // and add them to the returned object below.

  return { accessRegistry, batchRegistry, custodyLedger };
});

export default DeploymentModule;
