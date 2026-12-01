import { BatchDraftInputError } from "../../../../../../../backend/batch-drafts.mjs";
import { readBatchTransfers } from "../../../../../../../backend/batch-trace.mjs";
import { confirmCorrection, confirmDelivery, confirmTransfer } from "../../../../../../../backend/batch-transfers.mjs";
import { custodyContext, readJson, registrationError, requireLotCode } from "../../registration";

export async function GET(_request, { params }) {
  try {
    const lotCode = await requireLotCode(params);
    const { database, provider, ledger, chainId } = await custodyContext();
    return Response.json(await readBatchTransfers(database, provider, ledger, chainId, lotCode), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return registrationError(error);
  }
}

export async function POST(request, { params }) {
  try {
    const lotCode = await requireLotCode(params);
    const { action, txHash, transferId } = await readJson(request);
    if (!["dispatch", "delivery", "correction"].includes(action)
        || typeof txHash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(txHash)
        || (action !== "dispatch" && (typeof transferId !== "string" || !/^[1-9][0-9]{0,77}$/.test(transferId)))) {
      throw new BatchDraftInputError("Provide a valid action, transaction hash, and transfer ID for delivery or correction.");
    }
    const { database, provider, ledger, chainId } = await custodyContext();
    if (action === "dispatch") {
      return Response.json(await confirmTransfer(database, provider, ledger, chainId, lotCode, txHash));
    }
    const verify = action === "delivery" ? confirmDelivery : confirmCorrection;
    return Response.json(await verify(database, provider, ledger, chainId, lotCode, transferId, txHash));
  } catch (error) {
    return registrationError(error);
  }
}
