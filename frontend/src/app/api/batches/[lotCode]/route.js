import { readBatchDraft } from "../../../../../../backend/batch-drafts.mjs";
import { getMysqlPool } from "../../../../../../backend/mysql-pool.mjs";

export async function GET(_request, { params }) {
  const { lotCode } = await params;
  const code = lotCode.trim().toUpperCase();
  const headers = { "Cache-Control": "no-store" };

  if (code.length > 64 || !/^[A-Z0-9]+-[0-9]{4}-[0-9]{4}$/.test(code)) {
    return Response.json({ error: "Use a lot code like CHK-2026-0003." }, { status: 400, headers });
  }

  try {
    const batch = await readBatchDraft(getMysqlPool(), code);
    if (!batch) {
      return Response.json({ error: "Batch not found." }, { status: 404, headers });
    }
    return Response.json(batch, { headers });
  } catch (error) {
    console.error("Batch lookup failed:", error.code || error.message);
    return Response.json({ error: "Batch lookup failed." }, { status: 500, headers });
  }
}
