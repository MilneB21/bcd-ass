import { BatchDraftInputError } from "../../../../../backend/batch-drafts.mjs";
import { prepareDraft, readJson, registrationContext, registrationError } from "./registration";

export async function POST(request) {
  try {
    const body = await readJson(request);
    const lotCode = typeof body.lotCode === "string" ? body.lotCode.trim().toUpperCase() : "";
    if (lotCode.length > 64 || !/^[A-Z0-9]+-[0-9]{4}-[0-9]{4}$/.test(lotCode)) {
      throw new BatchDraftInputError("Use a lot code like CHK-2026-0006.");
    }
    const saved = await prepareDraft(await registrationContext(), { ...body, lotCode });
    return Response.json(saved);
  } catch (error) {
    return registrationError(error);
  }
}
