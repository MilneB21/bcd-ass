import hre from "hardhat";
import { sha256, toBytes } from "viem";
import { readDeployedAddresses, requireAddress } from "./deployedAddresses";

/**
 * Optional sample data for teammates (first group milestone, steps 1-2):
 *   - Supplier registers chicken batch CHK-2026-0001 (100 cases)
 *   - Supplier dispatches all 100 cases to the distribution centre, carried by the transporter
 *   - Transporter reports PickedUp, then Arrived
 *   - Distribution centre confirms receipt
 * The DC -> restaurant steps are left for the live demo in the frontend.
 *
 *   npm run seed   (after npm run deploy)
 */
const LOT_CODE = "CHK-2026-0001";
const DAY = 86_400n;

async function main() {
  const addresses = readDeployedAddresses();
  const batchRegistry = await hre.viem.getContractAt("BatchRegistry", requireAddress(addresses, "BatchRegistry"));
  const ledger = await hre.viem.getContractAt("CustodyLedger", requireAddress(addresses, "CustodyLedger"));
  const publicClient = await hre.viem.getPublicClient();
  const wallets = await hre.viem.getWalletClients();
  const [, supplier, dc] = wallets;
  const transporter = wallets[7];

  if ((await batchRegistry.read.getBatchIdByLotCode([LOT_CODE])) > 0n) {
    console.log(`${LOT_CODE} is already registered - nothing to seed.`);
    return;
  }

  const now = (await publicClient.getBlock()).timestamp;

  // In the real app Member 2's API computes this digest from the stored database record.
  const batchRecord = { lotCode: LOT_CODE, product: "Chicken fillet", quantity: 100, unit: "case" };
  const dataHash = sha256(toBytes(JSON.stringify(batchRecord)));

  const wait = (hash: `0x${string}`) => publicClient.waitForTransactionReceipt({ hash });

  await wait(
    await batchRegistry.write.registerBatch([1n, LOT_CODE, 100n, now - DAY, now + 14n * DAY, dataHash], {
      account: supplier.account,
    })
  );
  const batchId = await batchRegistry.read.getBatchIdByLotCode([LOT_CODE]);

  const deliveryNote = sha256(toBytes(JSON.stringify({ lotCode: LOT_CODE, to: "Demo Distribution Centre", quantity: 100 })));
  await wait(
    await ledger.write.createTransfer(
      [batchId, dc.account.address, 100n, now + DAY, deliveryNote, transporter.account.address],
      { account: supplier.account }
    )
  );
  const transferId = await ledger.read.transferCount();
  // Transporter reports progress: 1 = PickedUp, 3 = Arrived
  await wait(await ledger.write.updateShipmentStatus([transferId, 1, "Collected from supplier"], { account: transporter.account }));
  await wait(await ledger.write.updateShipmentStatus([transferId, 3, "At DC loading bay"], { account: transporter.account }));
  await wait(await ledger.write.confirmReceipt([transferId], { account: dc.account }));

  const dcBalance = await ledger.read.balanceOf([batchId, dc.account.address]);
  console.log(`Seeded batch #${batchId} (${LOT_CODE}): 100 cases supplier -> DC, transfer #${transferId} confirmed.`);
  console.log(`Distribution centre now holds ${dcBalance} cases, ready to dispatch to restaurants.`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
