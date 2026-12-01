import { BatchDraftInputError } from "../../../../../../../backend/batch-drafts.mjs";
import { confirmBatchRegistration } from "../../../../../../../backend/batch-registration.mjs";
import { readJson, registrationContext, registrationError } from "../../registration";

export async function POST(request, { params }) {
  try {
    const { lotCode } = await params;
    const { txHash } = await readJson(request);
    const code = lotCode.trim().toUpperCase();
    if (code.length > 64 || !/^[A-Z0-9]+-[0-9]{4}-[0-9]{4}$/.test(code)
        || typeof txHash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
      throw new BatchDraftInputError("Provide a valid lot code and 0x-prefixed transaction hash.");
    }
    const { database, provider, registry, chainId } = await registrationContext();
    return Response.json(await confirmBatchRegistration(database, provider, registry, chainId, code, txHash));
  } catch (error) {
    return registrationError(error);
  }
}
