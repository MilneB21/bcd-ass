import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Interface } from "ethers";
import { confirmEvidenceOnChain, EvidenceChainError } from "../evidence-chain.mjs";

const artifact = JSON.parse(readFileSync(new URL("../../hardhat/exports/abi/evidenceRegistry.json", import.meta.url)));
const iface = new Interface(artifact.abi);
const contractAddress = "0x610178da211fef7d417bc0e6fed39f05609ad788";
const actor = "0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc";
const txHash = `0x${"a".repeat(64)}`;
const lotCode = "CHK-2026-0006";
const sha = (bytes) => createHash("sha256").update(bytes).digest();

function setup({ eventBatchId = 42n, corruptedFile = false, kind = "Document" } = {}) {
  const file = Buffer.from("original halal certificate bytes");
  const digest = sha(file);
  const digestHex = `0x${digest.toString("hex")}`;
  const recordedBytes = Buffer.from(JSON.stringify({ lotCode }));
  const recordedHash = sha(recordedBytes);
  const eventName = kind === "Document" ? "DocumentRegistered" : "QualityCheckRecorded";
  const values = kind === "Document"
    ? [1n, eventBatchId, actor, "Halal certificate", digestHex]
    : [1n, eventBatchId, actor, "Freezer log", -180, false, digestHex];
  const event = iface.encodeEventLog(iface.getEvent(eventName), values);
  const receipt = {
    status: 1, to: contractAddress, from: actor, hash: txHash,
    blockNumber: 88, logs: [{ address: contractAddress, index: 0, topics: event.topics, data: event.data }],
  };
  const calls = [];
  const db = {
    async execute(sql, params) {
      calls.push({ sql, params });
      if (sql.includes("FROM batch_drafts")) return [[{
        record_bytes: recordedBytes, data_hash: recordedHash,
        submission_status: "confirmed", on_chain_batch_id: "42",
      }]];
      if (sql.includes("FROM batch_evidence") && !sql.includes("chain_registrations")) {
        return [[{ fileBytes: corruptedFile ? Buffer.from("altered") : file }]];
      }
      if (sql.includes("INSERT IGNORE")) return [{ affectedRows: 1 }];
      if (sql.includes("FROM batch_evidence_chain_registrations")) return [[{
        batchId: "42", digest, kind, recordId: "1",
        recordType: kind === "Document" ? "Halal certificate" : "Freezer log",
        chainId: "31337", contractAddress, registeredBy: actor,
        txHash: Buffer.from(txHash.slice(2), "hex"), blockNumber: 88, logIndex: 0,
      }]];
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  };
  const provider = {
    async getNetwork() { return { chainId: 31337n }; },
    async getTransactionReceipt() { return receipt; },
  };
  const evidence = {
    interface: iface,
    async getAddress() { return contractAddress; },
    async getDocument() { return { batchId: eventBatchId, sha256Digest: digestHex }; },
    async getQualityCheck() { return { batchId: eventBatchId, sha256Digest: digestHex }; },
  };
  return { db, provider, evidence, calls };
}

test("only a matching on-chain Document receipt confirms the original saved bytes", async () => {
  const { db, provider, evidence, calls } = setup();
  const result = await confirmEvidenceOnChain(db, provider, evidence, 31337, lotCode, txHash, "Document");
  assert.equal(result.recordId, "1");
  assert.equal(result.status, "confirmed");
  assert.equal(result.kind, "Document");
  assert.equal(calls.filter(({ sql }) => sql.includes("INSERT IGNORE")).length, 1);
});

test("quality checks can be confirmed using their own on-chain event", async () => {
  const { db, provider, evidence } = setup({ kind: "QualityCheck" });
  const result = await confirmEvidenceOnChain(db, provider, evidence, 31337, lotCode, txHash, "QualityCheck");
  assert.equal(result.recordType, "Freezer log");
});

test("rejects an event for another batch without writing a confirmed database row", async () => {
  const { db, provider, evidence, calls } = setup({ eventBatchId: 99n });
  await assert.rejects(confirmEvidenceOnChain(db, provider, evidence, 31337, lotCode, txHash, "Document"), EvidenceChainError);
  assert.equal(calls.some(({ sql }) => sql.includes("INSERT IGNORE")), false);
});

test("rejects evidence when the original stored file has been altered", async () => {
  const { db, provider, evidence, calls } = setup({ corruptedFile: true });
  await assert.rejects(confirmEvidenceOnChain(db, provider, evidence, 31337, lotCode, txHash, "Document"), EvidenceChainError);
  assert.equal(calls.some(({ sql }) => sql.includes("INSERT IGNORE")), false);
});
