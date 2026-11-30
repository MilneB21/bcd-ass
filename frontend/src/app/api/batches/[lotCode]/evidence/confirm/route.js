import { Contract } from "ethers";
import evidenceAbi from "../../../../../../abi/evidenceRegistry.json";
import deployment from "../../../../../../abi/deployment.json";
import { confirmEvidenceOnChain, listConfirmedEvidence } from "../../../../../../../../backend/evidence-chain.mjs";
import { readJson, registrationContext, registrationError, requireLotCode } from "../../../registration";

async function context() {
  const { database, provider, chainId } = await registrationContext();
  const address = process.env.NEXT_PUBLIC_EVIDENCE_REGISTRY_ADDRESS || deployment.contracts.EvidenceRegistry;
  if (!address) throw new Error("Deploy EvidenceRegistry and export its address first.");
  return { database, provider, chainId, evidence: new Contract(address, evidenceAbi.abi, provider) };
}

export async function GET(_request, { params }) {
  try {
    const lotCode = await requireLotCode(params);
    const { database, evidence, chainId } = await context();
    return Response.json(await listConfirmedEvidence(database, evidence, chainId, lotCode), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return registrationError(error);
  }
}

export async function POST(request, { params }) {
  try {
    const lotCode = await requireLotCode(params);
    const { txHash, kind } = await readJson(request);
    const { database, provider, evidence, chainId } = await context();
    return Response.json(await confirmEvidenceOnChain(database, provider, evidence, chainId, lotCode, txHash, kind));
  } catch (error) {
    return registrationError(error);
  }
}
