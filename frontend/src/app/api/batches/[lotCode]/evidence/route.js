import { BatchDraftInputError } from "../../../../../../../backend/batch-drafts.mjs";
import { maxEvidenceBytes, storeBatchEvidence, verifyBatchEvidence } from "../../../../../../../backend/batch-evidence.mjs";
import { getMysqlPool } from "../../../../../../../backend/mysql-pool.mjs";
import { registrationError, requireLotCode } from "../../registration";

export async function POST(request, { params }) {
  try {
    const lotCode = await requireLotCode(params);
    let form;
    try {
      form = await request.formData();
    } catch {
      throw new BatchDraftInputError("Upload evidence as multipart form data.");
    }
    const file = form.get("file");
    const dataHash = form.get("dataHash");
    if (!(file instanceof File) || file.size > maxEvidenceBytes || file.name.length > 255) {
      throw new BatchDraftInputError("Provide a file smaller than 16 MiB with a filename up to 255 characters.");
    }
    if (dataHash !== null && (typeof dataHash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(dataHash))) {
      throw new BatchDraftInputError("Provide a valid 0x-prefixed SHA-256 digest for verification.");
    }

    const database = getMysqlPool();
    const bytes = Buffer.from(await file.arrayBuffer());
    const result = dataHash === null
      ? await storeBatchEvidence(database, lotCode, file.name, bytes)
      : await verifyBatchEvidence(database, lotCode, dataHash, bytes);
    return Response.json(result);
  } catch (error) {
    return registrationError(error);
  }
}
