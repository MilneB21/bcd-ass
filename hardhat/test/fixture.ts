import hre from "hardhat";
import { sha256, toBytes, zeroAddress } from "viem";
import { time } from "@nomicfoundation/hardhat-toolbox-viem/network-helpers";
import DeploymentModule from "../ignition/modules/Deployment";

export const DAY = 86_400n;
export const HOUR = 3_600n;

/**
 * Deploys with the real Ignition module (the same one `npm run deploy` uses), so the tests
 * also check the deployment: 3 contracts, 7 demo organisations and 4 products.
 */
export async function deployCoreFixture() {
  const wallets = await hre.viem.getWalletClients();
  const [admin, supplier, dc, restaurantA, restaurantB, qualityOfficer, auditor, transporter, outsider] = wallets;

  const { accessRegistry: access, batchRegistry: batches, custodyLedger: ledger, evidenceRegistry: evidence, withdrawalManager: withdrawal } =
    await hre.ignition.deploy(DeploymentModule);

  const publicClient = await hre.viem.getPublicClient();
  return { access, batches, ledger, evidence, withdrawal, publicClient, admin, supplier, dc, restaurantA, restaurantB, qualityOfficer, auditor, transporter, outsider };
}

/** Same as deployCoreFixture plus one registered chicken batch of 100 cases (batch id 1). */
export async function batchFixture() {
  const f = await deployCoreFixture();
  const now = BigInt(await time.latest());
  const dataHash = sha256(toBytes("CHK-2026-0001 chicken 100 cases"));
  await f.batches.write.registerBatch([1n, "CHK-2026-0001", 100n, now - DAY, now + 14n * DAY, dataHash], {
    account: f.supplier.account,
  });
  return { ...f, batchId: 1n, dataHash };
}

/** batchFixture plus the 100 cases already received by the distribution centre (transfer id 1). */
export async function atDistributionCentreFixture() {
  const f = await batchFixture();
  const now = BigInt(await time.latest());
  await f.ledger.write.createTransfer([f.batchId, f.dc.account.address, 100n, now + DAY, docHash("to-dc"), zeroAddress], {
    account: f.supplier.account,
  });
  await f.ledger.write.confirmReceipt([1n], { account: f.dc.account });
  return f;
}

export const docHash = (label: string) => sha256(toBytes(label));
