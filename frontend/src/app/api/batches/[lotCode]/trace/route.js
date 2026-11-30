import { readBatchTrace } from "../../../../../../../backend/batch-trace.mjs";
import { custodyContext, registrationError, requireLotCode } from "../../registration";

export async function GET(_request, { params }) {
  try {
    const lotCode = await requireLotCode(params);
    const { database, provider, ledger, chainId } = await custodyContext();
    return Response.json(await readBatchTrace(database, provider, ledger, chainId, lotCode), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return registrationError(error);
  }
}
