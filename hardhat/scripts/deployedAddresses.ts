import fs from "fs";
import path from "path";
import type { Address } from "viem";

/** Reads the addresses Ignition wrote after `npm run deploy`. */
export function readDeployedAddresses(chainId = 31337): Record<string, Address> {
  const file = path.join(__dirname, "..", "ignition", "deployments", `chain-${chainId}`, "deployed_addresses.json");
  if (!fs.existsSync(file)) return {};
  const raw = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, Address>;
  // Keys look like "DeploymentModule#CustodyLedger" - keep only the contract name
  const result: Record<string, Address> = {};
  for (const [key, value] of Object.entries(raw)) {
    result[key.split("#").pop()!] = value;
  }
  return result;
}

export function requireAddress(addresses: Record<string, Address>, name: string): Address {
  const address = addresses[name];
  if (!address) {
    throw new Error(`${name} address not found. Start "npx hardhat node" and run "npm run deploy" first.`);
  }
  return address;
}
