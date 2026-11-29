import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { readFile, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { Contract, JsonRpcProvider, ZeroAddress, ZeroHash } from "ethers";
import mysql from "mysql2/promise";
import { createBatchDraft, readBatchDraft } from "./batch-drafts.mjs";
import { confirmBatchRegistration, readRegistrationDraft } from "./batch-registration.mjs";
import { confirmCorrection, confirmDelivery, confirmTransfer, readDispatchBatch, readSavedCorrection, readSavedTransfer } from "./batch-transfers.mjs";
import { readBatchTrace, readBatchTransfers } from "./batch-trace.mjs";
import { maxEvidenceBytes, storeBatchEvidence, verifyBatchEvidence } from "./batch-evidence.mjs";

const [command, lotCode, sourcePath, chainArgument, extraArgument] = process.argv.slice(2);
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
    } else if (command === "store-evidence" || command === "verify-evidence") {
      draft = await runEvidenceCommand(database);
    } else {
      draft = await runChainCommand(database);
    }
    if (draft) {
      console.log(JSON.stringify(draft, null, 2));
    } else {
      console.error(`No draft found for ${lotCode}.`);
      process.exitCode = 1;
    }
  } catch (error) {
    let reason = error.code ?? error.message;
    if (error.code === "ER_DUP_ENTRY") {
      reason = "The lot code or on-chain batch ID already exists in MySQL.";
    } else if (error.code === "ER_ACCESS_DENIED_ERROR") {
      reason = "MySQL rejected the username or password.";
    }
    console.error(`Couldn't complete ${command}: ${reason}`);
    process.exitCode = 1;
  } finally {
    await database?.end();
  }
}

async function runEvidenceCommand(database) {
  if (!sourcePath) throw new Error("Provide the path to the evidence file.");
  const file = await stat(sourcePath);
  if (!file.isFile() || file.size > maxEvidenceBytes) {
    throw new Error("Provide an evidence file smaller than 16 MiB.");
  }
  const bytes = await readFile(sourcePath);
  if (command === "store-evidence") {
    return await storeBatchEvidence(database, lotCode, basename(sourcePath), bytes);
  }
  return await verifyBatchEvidence(database, lotCode, chainArgument, bytes);
}

async function runChainCommand(database) {
  const exportsDirectory = sourcePath;
  if (!exportsDirectory) {
    throw new Error("Provide the path to Member 1's hardhat exports folder.");
  }
  const deployment = JSON.parse(await readFile(join(exportsDirectory, "deployment.json"), "utf8"));
  const signDelivery = command === "receive" || command === "dispute";
  const deliveryCommand = signDelivery || command === "confirm-delivery";
  const correctionCommand = command === "resolve" || command === "confirm-correction";
  const dispatchCommand = command === "dispatch" || command === "dispatch-restaurant";
  const transferCommand = correctionCommand || deliveryCommand || dispatchCommand
    || ["confirm-transfer", "trace", "list-transfers"].includes(command);
  const abiFile = transferCommand ? "custodyLedger.json" : "batchRegistry.json";
  const contractName = transferCommand ? "CustodyLedger" : "BatchRegistry";
  const { abi } = JSON.parse(await readFile(join(exportsDirectory, "abi", abiFile), "utf8"));
  const provider = new JsonRpcProvider(deployment.rpcUrl);
  const contract = new Contract(deployment.contracts[contractName], abi, provider);

  try {
    if (command === "create") {
      if ((await provider.getNetwork()).chainId !== BigInt(deployment.chainId)) {
        throw new Error("Hardhat is on a different chain ID from the deployment export.");
      }
      return await createBatchDraft(database, contract, sampleChickenBatch(lotCode));
    }
    if (command === "list-transfers") {
      return await readBatchTransfers(database, provider, contract, deployment.chainId, lotCode);
    }
    if (command === "trace") {
      const result = await readBatchTrace(database, provider, contract, deployment.chainId, lotCode);
      const names = new Map(deployment.accounts.map((account) => [account.address.toLowerCase(), account.name]));
      for (const restaurant of result.restaurants) {
        restaurant.name = names.get(restaurant.wallet.toLowerCase()) ?? null;
      }
      return result;
    }
    let txHash = chainArgument;
    if (dispatchCommand || command === "register" || signDelivery || command === "resolve") {
      // Only local demo commands use an unlocked Hardhat account.
      const rpc = new URL(deployment.rpcUrl);
      if (rpc.hostname !== "127.0.0.1" || (await provider.getNetwork()).chainId !== 31337n) {
        throw new Error("The demo signing commands require local Hardhat chain 31337.");
      }
    }
    if (deliveryCommand) {
      const receiptHash = signDelivery
        ? await submitDemoReceipt(database, provider, contract, deployment, chainArgument)
        : extraArgument;
      return await confirmDelivery(database, provider, contract, deployment.chainId, lotCode, chainArgument, receiptHash);
    }
    if (correctionCommand) {
      const correctionHash = command === "resolve"
        ? await resolveDemoDispute(database, provider, contract, deployment, chainArgument)
        : extraArgument;
      return await confirmCorrection(database, provider, contract, deployment.chainId, lotCode, chainArgument, correctionHash);
    }
    if (dispatchCommand) {
      txHash = await dispatchDemoBatch(database, provider, contract, deployment);
    } else if (command === "register") {
      const draft = await readRegistrationDraft(database, lotCode);
      if (draft.submission_status !== "pending") {
        throw new Error("Only pending drafts can be registered.");
      }
      const { productId, quantity, productionDate, expiryDate, unit } = draft.record;
      const product = await contract.getProduct(productId);
      if (product.unit !== unit) {
        throw new Error("The draft's unit does not match the product registered on Hardhat.");
      }
      const supplier = deployment.accounts.find((account) => account.role === "SUPPLIER");
      const signer = await provider.getSigner(supplier.address);
      const tx = await contract.connect(signer).registerBatch(
        productId, lotCode, quantity, productionDate, expiryDate, draft.dataHash,
      );
      txHash = tx.hash;
      console.error(`Registration transaction: ${txHash}`);
      await tx.wait();
    }
    if (transferCommand) {
      return await confirmTransfer(database, provider, contract, deployment.chainId, lotCode, txHash);
    }
    return await confirmBatchRegistration(database, provider, contract, deployment.chainId, lotCode, txHash);
  } catch (error) {
    if (error.code !== "CALL_EXCEPTION") throw error;
    const data = error.data ?? error.info?.error?.data?.data;
    const decoded = typeof data === "string" ? contract.interface.parseError(data) : null;
    throw new Error(`Hardhat rejected the call: ${decoded?.name ?? error.shortMessage ?? error.message}`);
  } finally {
    provider.destroy();
  }
}

async function resolveDemoDispute(database, provider, ledger, deployment, transferId) {
  const saved = await readSavedTransfer(database, provider, ledger, deployment.chainId, lotCode, transferId);
  await readSavedCorrection(database, saved.identity);
  if (saved.transfer.custody_status !== "Disputed") throw new Error("Only a saved disputed transfer can be resolved.");

  const signer = await provider.getSigner(saved.transfer.sender_wallet);
  const tx = await ledger.connect(signer).recordCorrection(
    transferId, saved.transfer.quantity_reported, "Sender accepts the receiver's reported count.",
  );
  console.error(`Correction transaction: ${tx.hash}`);
  await tx.wait();
  return tx.hash;
}

async function submitDemoReceipt(database, provider, ledger, deployment, transferId) {
  const { transfer } = await readSavedTransfer(database, provider, ledger, deployment.chainId, lotCode, transferId);
  if (transfer.custody_status !== "InTransit") {
    throw new Error("Only an in-transit transfer can be received or disputed.");
  }

  const disputed = command === "dispute";
  const quantity = extraArgument;
  if (disputed && (!/^(0|[1-9][0-9]{0,77})$/.test(quantity) || BigInt(quantity) >= BigInt(transfer.quantity_sent))) {
    throw new Error("Report a nonnegative whole quantity below the dispatched quantity.");
  }
  const signer = await provider.getSigner(transfer.receiver_wallet);
  const receiverLedger = ledger.connect(signer);
  const tx = disputed
    ? await receiverLedger.disputeReceipt(transferId, quantity, `Counted ${quantity} of ${transfer.quantity_sent} units at delivery.`)
    : await receiverLedger.confirmReceipt(transferId);
  console.error(`${disputed ? "Dispute" : "Delivery"} transaction: ${tx.hash}`);
  await tx.wait();
  return tx.hash;
}

async function dispatchDemoBatch(database, provider, ledger, deployment) {
  const batch = await readDispatchBatch(database, provider, deployment.chainId, lotCode);
  const centre = deployment.accounts.find((account) => account.role === "DISTRIBUTION_CENTRE");
  const { sender, receiver, quantity } = command === "dispatch-restaurant"
    ? restaurantDispatch(deployment.accounts, centre.address, batch.record.quantity)
    : { sender: batch.supplier_wallet, receiver: centre.address, quantity: batch.record.quantity };

  const [[priorTransfer]] = await database.execute(
    `SELECT transfer_id FROM batch_transfers
     WHERE chain_id = ? AND ledger_wallet = ? AND batch_id = ?
       AND sender_wallet = ? AND receiver_wallet = ? LIMIT 1`,
    [String(deployment.chainId), (await ledger.getAddress()).toLowerCase(), batch.on_chain_batch_id,
      sender, receiver],
  );
  if (priorTransfer) {
    throw new Error(`Transfer ${priorTransfer.transfer_id} is already saved for this demo route.`);
  }

  const deadlineSeconds = command === "dispatch" && chainArgument ? Number(chainArgument) : 86_400;
  if (!Number.isSafeInteger(deadlineSeconds) || deadlineSeconds <= 0) {
    throw new Error("Enter a positive whole number of seconds for the delivery deadline.");
  }
  // The pending block reflects Hardhat's clock, including any local demo time offsets.
  const pendingBlock = await provider.send("eth_getBlockByNumber", ["pending", false]);
  const expectedBy = BigInt(pendingBlock.timestamp) + BigInt(deadlineSeconds);
  const signer = await provider.getSigner(sender);
  const tx = await ledger.connect(signer).createTransfer(
    batch.on_chain_batch_id, receiver, quantity, expectedBy, ZeroHash, ZeroAddress,
  );
  console.error(`Dispatch transaction: ${tx.hash}`);
  await tx.wait();
  return tx.hash;
}

function restaurantDispatch(accounts, sender, batchQuantity) {
  const restaurantIndex = { A: 3, B: 4 }[chainArgument];
  const restaurant = accounts.find((account) => account.index === restaurantIndex && account.role === "RESTAURANT");
  if (!restaurant) throw new Error("Choose demo restaurant A or B.");

  const quantity = extraArgument;
  if (!/^[1-9][0-9]{0,77}$/.test(quantity) || BigInt(quantity) > BigInt(batchQuantity)) {
    throw new Error("Provide a whole number of cases between 1 and the batch quantity.");
  }
  return { sender, receiver: restaurant.address, quantity };
}

function sampleChickenBatch(lotCode) {
  const day = 86_400;
  const now = Math.floor(Date.now() / 1000);
  return {
    lotCode,
    productId: "1",
    quantity: "100",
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
