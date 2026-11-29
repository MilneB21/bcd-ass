import fs from "fs";
import path from "path";
import hre from "hardhat";
import { getAddress } from "viem";
import { CORE_CONTRACTS, DEMO_ORGS, MEMBER4_CONTRACTS, ROLES } from "../utils/constants";
import { readDeployedAddresses } from "./deployedAddresses";

/**
 * Handover for Members 2-4. Run after `npm run deploy`:
 *
 *   npm run export
 *
 * Writes:
 *   exports/abi/<contract>.json   { contractName, abi } - same shape the tutorial uses (import x; x.abi)
 *   exports/deployment.json       chain id, contract addresses, role ids, demo accounts
 *   exports/frontend.env          NEXT_PUBLIC_..._ADDRESS lines to paste into the frontend .env
 * and, if ../frontend exists, copies the ABI files into ../frontend/src/abi/.
 */
const toCamel = (name: string) => name.charAt(0).toLowerCase() + name.slice(1);
const toEnvName = (name: string) =>
  `NEXT_PUBLIC_${name.replace(/([a-z])([A-Z])/g, "$1_$2").toUpperCase()}_ADDRESS`;

async function main() {
  const root = path.join(__dirname, "..");
  const outDir = path.join(root, "exports");
  const abiDir = path.join(outDir, "abi");
  fs.mkdirSync(abiDir, { recursive: true });

  const names: string[] = [...CORE_CONTRACTS];
  for (const name of MEMBER4_CONTRACTS) {
    if (await hre.artifacts.artifactExists(name)) names.push(name);
  }

  for (const name of names) {
    const artifact = await hre.artifacts.readArtifact(name);
    const file = path.join(abiDir, `${toCamel(name)}.json`);
    fs.writeFileSync(file, JSON.stringify({ contractName: name, abi: artifact.abi }, null, 2));
  }

  const addresses = readDeployedAddresses();
  const wallets = await hre.viem.getWalletClients();
  const deployment = {
    chainId: 31337,
    rpcUrl: "http://127.0.0.1:8545",
    contracts: Object.fromEntries(names.map((n) => [n, addresses[n] ?? null])),
    roles: ROLES,
    accounts: [
      { index: 0, address: getAddress(wallets[0].account.address), name: "Administrator", role: "ADMIN" },
      ...DEMO_ORGS.map((o) => ({
        index: o.accountIndex,
        address: getAddress(wallets[o.accountIndex].account.address),
        name: `${o.name} (${o.location})`,
        role: Object.entries(ROLES).find(([, v]) => v === o.role)![0],
      })),
    ],
  };
  fs.writeFileSync(path.join(outDir, "deployment.json"), JSON.stringify(deployment, null, 2));

  const envLines = names.map((n) => `${toEnvName(n)}="${addresses[n] ?? ""}"`);
  fs.writeFileSync(path.join(outDir, "frontend.env"), envLines.join("\n") + "\n");

  const frontendAbiDir = path.join(root, "..", "frontend", "src", "abi");
  if (fs.existsSync(path.join(root, "..", "frontend"))) {
    fs.mkdirSync(frontendAbiDir, { recursive: true });
    for (const file of fs.readdirSync(abiDir)) {
      fs.copyFileSync(path.join(abiDir, file), path.join(frontendAbiDir, file));
    }
    console.log(`Copied ABIs to ${frontendAbiDir}`);
  }

  console.log(`Exported ${names.length} ABIs to ${abiDir}`);
  if (Object.keys(addresses).length === 0) {
    console.log("No deployment found - run `npm run deploy` first to fill in the addresses.");
  } else {
    console.log("\nPaste into the frontend .env:\n" + envLines.join("\n"));
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
