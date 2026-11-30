import { expect } from "chai";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox-viem/network-helpers";
import { getAddress, sha256, toBytes, zeroHash } from "viem";
import { ROLES } from "../utils/constants";
import { batchFixture } from "./fixture";

describe("EvidenceRegistry (Member 4, Feature 4)", function () {
  it("registers a certificate linked to the correct batch", async function () {
    const { evidence, supplier, batchId } = await loadFixture(batchFixture);
    const digest = sha256(toBytes("demo halal certificate bytes"));

    await evidence.write.registerDocument([batchId, "Halal certificate", digest], { account: supplier.account });
    const stored = await evidence.read.getDocument([1n]);
    expect(stored.id).to.equal(1n);
    expect(stored.batchId).to.equal(batchId);
    expect(stored.documentType).to.equal("Halal certificate");
    expect(stored.sha256Digest).to.equal(digest);
    expect(stored.registeredBy).to.equal(getAddress(supplier.account.address));
    expect(stored.registeredAt).to.not.equal(0n);
    expect(await evidence.read.getBatchDocumentIds([batchId])).to.deep.equal([1n]);
    expect(await evidence.read.documentCount()).to.equal(1n);
  });

  it("verifies the original SHA-256 hash and detects an altered file", async function () {
    const { evidence, auditor, supplier, batchId } = await loadFixture(batchFixture);
    const original = sha256(toBytes("certificate original"));
    const changed = sha256(toBytes("certificate altered"));
    await evidence.write.registerDocument([batchId, "Halal certificate", original], { account: supplier.account });

    // Read-only verification is accessible to auditors without making a transaction.
    expect(await evidence.read.verifyDigest([1n, original], { account: auditor.account })).to.equal(true);
    expect(await evidence.read.verifyDigest([1n, changed], { account: auditor.account })).to.equal(false);
  });

  it("keeps multiple evidence records append-only instead of overwriting a digest", async function () {
    const { evidence, supplier, qualityOfficer, batchId } = await loadFixture(batchFixture);
    const first = sha256(toBytes("first certificate"));
    const second = sha256(toBytes("updated certificate"));
    await evidence.write.registerDocument([batchId, "Halal", first], { account: supplier.account });
    await evidence.write.registerDocument([batchId, "Halal updated", second], { account: qualityOfficer.account });

    expect(await evidence.read.getBatchDocumentIds([batchId])).to.deep.equal([1n, 2n]);
    expect((await evidence.read.getDocument([1n])).sha256Digest).to.equal(first);
    expect((await evidence.read.getDocument([2n])).sha256Digest).to.equal(second);
  });

  it("records a signed cold-chain quality check with the evidence digest", async function () {
    const { evidence, transporter, batchId } = await loadFixture(batchFixture);
    const digest = sha256(toBytes("temperature sensor log, 4.5 C"));

    await evidence.write.recordQualityCheck([batchId, "Cold-chain temperature", 45, true, digest], {
      account: transporter.account,
    });
    const check = await evidence.read.getQualityCheck([1n]);
    expect(check.batchId).to.equal(batchId);
    expect(check.temperatureDeciCelsius).to.equal(45);
    expect(check.passed).to.equal(true);
    expect(check.recordedBy).to.equal(getAddress(transporter.account.address));
    expect(await evidence.read.getBatchQualityCheckIds([batchId])).to.deep.equal([1n]);
    expect(await evidence.read.verifyQualityCheckDigest([1n, digest])).to.equal(true);
    expect(await evidence.read.verifyQualityCheckDigest([1n, sha256(toBytes("tampered"))])).to.equal(false);
  });

  it("allows negative temperature checks and a reported failure", async function () {
    const { evidence, dc, batchId } = await loadFixture(batchFixture);
    const digest = sha256(toBytes("-18.0 Celsius freezer check"));
    await evidence.write.recordQualityCheck([batchId, "Freezer storage", -180, false, digest], {
      account: dc.account,
    });
    const check = await evidence.read.getQualityCheck([1n]);
    expect(check.temperatureDeciCelsius).to.equal(-180);
    expect(check.passed).to.equal(false);
  });

  it("rejects unregistered batches and invalid evidence", async function () {
    const { evidence, supplier, batchId } = await loadFixture(batchFixture);
    const digest = sha256(toBytes("valid document"));
    const as = { account: supplier.account };

    await expect(evidence.write.registerDocument([99n, "Halal", digest], as)).to.be.rejectedWith("BatchNotFound");
    await expect(evidence.write.registerDocument([batchId, "", digest], as)).to.be.rejectedWith("EmptyEvidenceType");
    await expect(evidence.write.registerDocument([batchId, "Halal", zeroHash], as)).to.be.rejectedWith("InvalidDigest");
    await expect(evidence.write.recordQualityCheck([99n, "Temperature", 40, true, digest], as)).to.be.rejectedWith("BatchNotFound");
    await expect(evidence.write.recordQualityCheck([batchId, "", 40, true, digest], as)).to.be.rejectedWith("EmptyEvidenceType");
    await expect(evidence.write.recordQualityCheck([batchId, "Temperature", 40, true, zeroHash], as)).to.be.rejectedWith("InvalidDigest");
  });

  it("rejects unapproved contributors and a revoked supplier", async function () {
    const { access, evidence, supplier, auditor, outsider, batchId } = await loadFixture(batchFixture);
    const digest = sha256(toBytes("file"));

    await expect(
      evidence.write.registerDocument([batchId, "Halal", digest], { account: auditor.account })
    ).to.be.rejectedWith("UnauthorisedContributor");
    await expect(
      evidence.write.recordQualityCheck([batchId, "Temperature", 40, true, digest], { account: outsider.account })
    ).to.be.rejectedWith("UnauthorisedContributor");

    await access.write.revokeRole([ROLES.SUPPLIER, supplier.account.address]);
    await expect(
      evidence.write.registerDocument([batchId, "Halal", digest], { account: supplier.account })
    ).to.be.rejectedWith("UnauthorisedContributor");
  });

  it("rejects reads of unknown document and quality-check IDs", async function () {
    const { evidence } = await loadFixture(batchFixture);
    await expect(evidence.read.getDocument([0n])).to.be.rejectedWith("DocumentNotFound");
    await expect(evidence.read.verifyDigest([100n, zeroHash])).to.be.rejectedWith("DocumentNotFound");
    await expect(evidence.read.getQualityCheck([1n])).to.be.rejectedWith("QualityCheckNotFound");
  });
});
