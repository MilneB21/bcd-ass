import { Contract, JsonRpcProvider } from "ethers";
import deployment from "../../../abi/deployment.json";
import batchRegistry from "../../../abi/batchRegistry.json";
import custodyLedger from "../../../abi/custodyLedger.json";
import { getMysqlPool } from "../../../../../backend/mysql-pool.mjs";
import { BatchDraftInputError, createBatchDraft, readBatchDraft } from "../../../../../backend/batch-drafts.mjs";
import {
  BatchRegistrationError, confirmBatchRegistration, readRegistrationDraft,
} from "../../../../../backend/batch-registration.mjs";

let provider;

async function chainContext() {
  provider ??= new JsonRpcProvider(process.env.BCD_RPC_URL || deployment.rpcUrl);
  const chainId = deployment.chainId;
  if ((await provider.getNetwork()).chainId !== BigInt(chainId)) {
    throw new Error("The backend RPC is on a different chain from the deployment.");
  }
  return { database: getMysqlPool(), provider, chainId };
}

export async function registrationContext() {
  const context = await chainContext();
  const address = process.env.NEXT_PUBLIC_BATCH_REGISTRY_ADDRESS || deployment.contracts.BatchRegistry;
  return { ...context, registry: new Contract(address, batchRegistry.abi, context.provider) };
}

export async function custodyContext() {
  const context = await chainContext();
  const address = process.env.NEXT_PUBLIC_CUSTODY_LEDGER_ADDRESS || deployment.contracts.CustodyLedger;
  return { ...context, ledger: new Contract(address, custodyLedger.abi, context.provider) };
}

export async function requireLotCode(params) {
  const { lotCode } = await params;
  const code = lotCode.trim().toUpperCase();
  if (code.length > 64 || !/^[A-Z0-9]+-[0-9]{4}-[0-9]{4}$/.test(code)) {
    throw new BatchDraftInputError("Use a lot code like CHK-2026-0006.");
  }
  return code;
}

export async function prepareDraft(context, input) {
  const { database, registry, provider, chainId } = context;
  const { lotCode } = input;
  const [existing, onChainId] = await Promise.all([
    readBatchDraft(database, lotCode),
    registry.getBatchIdByLotCode(lotCode),
  ]);
  if (!existing) {
    if (onChainId !== 0n) throw new BatchRegistrationError("This lot is already registered. Choose a fresh lot code.");
    try {
      return await createBatchDraft(database, registry, input);
    } catch (error) {
      if (error.code !== "ER_DUP_ENTRY") throw error;
    }
  }

  const saved = await readRegistrationDraft(database, lotCode);
  if (["productId", "quantity", "productionDate", "expiryDate"].some(key => saved.record[key] !== input[key])) {
    throw new BatchRegistrationError("This lot already has different draft details. Restore those details or use a fresh lot code.");
  }
  if (onChainId !== 0n) {
    const [event] = await registry.queryFilter(registry.filters.BatchRegistered(onChainId));
    if (!event) throw new BatchRegistrationError("The existing batch has no available registration receipt.");
    return await confirmBatchRegistration(database, provider, registry, chainId, lotCode, event.transactionHash);
  }
  if (saved.submission_status !== "pending") {
    throw new BatchRegistrationError("This lot belongs to an earlier registration. Choose a fresh lot code.");
  }
  return { ...saved.record, onChainBatchId: null, submissionStatus: "pending", dataHash: saved.dataHash };
}

export async function readJson(request) {
  try {
    const body = await request.json();
    if (body && typeof body === "object" && !Array.isArray(body)) return body;
  } catch {
    // Use the same response for malformed JSON and non-object bodies.
  }
  throw new BatchDraftInputError("Provide a JSON object.");
}

export function registrationError(error) {
  if (error instanceof BatchDraftInputError || error.revert?.name === "ProductNotFound") {
    return Response.json({ error: error.message }, { status: 400 });
  }
  if (error instanceof BatchRegistrationError || ["BatchTransferError", "BatchEvidenceError", "EvidenceChainError"].includes(error.name)) {
    return Response.json({ error: error.message }, { status: 409 });
  }
  if (error.code === "ER_DUP_ENTRY") {
    return Response.json({ error: "This on-chain ID already exists in MySQL. Check that the database belongs to this Hardhat deployment." }, { status: 409 });
  }
  console.error("Batch API failed:", error.code || error.message);
  return Response.json({ error: "The batch service could not complete the request. Check MySQL and Hardhat." }, { status: 503 });
}
