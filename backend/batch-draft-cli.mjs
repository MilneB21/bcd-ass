import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Contract, JsonRpcProvider } from "ethers";
import mysql from "mysql2/promise";
import { createBatchDraft, readBatchDraft } from "./batch-drafts.mjs";
import { confirmBatchRegistration, readRegistrationDraft } from "./batch-registration.mjs";

const [command, lotCode, exportsDirectory, suppliedTxHash] = process.argv.slice(2);
const password = lotCode && (process.env.BCD_DB_PASSWORD || await promptForPassword());

if (!lotCode || !password) {
  console.error("Provide a lot code and enter a MySQL password in an interactive terminal.");
  process.exitCode = 1;
} else {
  let database;
  try {
    database = await mysql.createConnection({
      host: "127.0.0.1",
      port: 3306,
      user: process.env.BCD_DB_USER ?? "root",
      password,
      database: "bcd_traceability",
    });

    let draft;
    if (command === "read") {
      draft = await readBatchDraft(database, lotCode);
    } else if (command === "create") {
      draft = await createBatchDraft(database, sampleChickenBatch(lotCode));
    } else {
      draft = await registerOrConfirm(database);
    }
    if (draft) {
      console.log(JSON.stringify(draft, null, 2));
    } else {
      console.error(`No draft found for ${lotCode}.`);
      process.exitCode = 1;
    }
  } catch (error) {
    const reason = error.code === "ER_DUP_ENTRY"
      ? "The lot code or on-chain batch ID already exists in MySQL."
      : error.code ?? error.message;
    console.error(`Couldn't ${command} the batch draft: ${reason}`);
    process.exitCode = 1;
  } finally {
    await database?.end();
  }
}

async function registerOrConfirm(database) {
  if (!exportsDirectory) {
    throw new Error("Provide the path to Member 1's hardhat exports folder.");
  }
  const deployment = JSON.parse(await readFile(join(exportsDirectory, "deployment.json"), "utf8"));
  const { abi } = JSON.parse(await readFile(join(exportsDirectory, "abi", "batchRegistry.json"), "utf8"));
  const provider = new JsonRpcProvider(deployment.rpcUrl);
  const registry = new Contract(deployment.contracts.BatchRegistry, abi, provider);

  try {
    let txHash = suppliedTxHash;
    if (command === "register") {
      // Only the local demo command uses an unlocked Hardhat supplier account.
      const rpc = new URL(deployment.rpcUrl);
      if (rpc.hostname !== "127.0.0.1" || (await provider.getNetwork()).chainId !== 31337n) {
        throw new Error("The demo registration command requires local Hardhat chain 31337.");
      }
      const draft = await readRegistrationDraft(database, lotCode);
      if (draft.submission_status !== "pending") {
        throw new Error("Only pending drafts can be registered.");
      }
      const supplier = deployment.accounts.find((account) => account.role === "SUPPLIER");
      const signer = await provider.getSigner(supplier.address);
      const { productId, quantity, productionDate, expiryDate } = draft.record;
      const tx = await registry.connect(signer).registerBatch(
        productId, lotCode, quantity, productionDate, expiryDate, draft.dataHash,
      );
      txHash = tx.hash;
      console.error(`Registration transaction: ${txHash}`);
      await tx.wait();
    }
    return await confirmBatchRegistration(database, provider, registry, deployment.chainId, lotCode, txHash);
  } finally {
    provider.destroy();
  }
}

function sampleChickenBatch(lotCode) {
  const day = 86_400;
  const now = Math.floor(Date.now() / 1000);
  return {
    lotCode,
    productId: "1",
    quantity: "100",
    unit: "case",
    productionDate: now - day,
    expiryDate: now + 14 * day,
  };
}

async function promptForPassword() {
  if (!process.stdin.isTTY) return undefined;

  const hiddenOutput = new Writable({
    write(_chunk, _encoding, callback) {
      callback();
    },
  });
  const prompt = createInterface({
    input: process.stdin,
    output: hiddenOutput,
    terminal: true,
    historySize: 0,
  });

  process.stderr.write("MySQL password (typing is hidden): ");
  try {
    return await prompt.question("");
  } finally {
    prompt.close();
    process.stderr.write("\n");
  }
}
