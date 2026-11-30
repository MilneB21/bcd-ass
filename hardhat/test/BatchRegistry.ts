import { expect } from "chai";
import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox-viem/network-helpers";
import { getAddress, keccak256, toBytes, zeroHash } from "viem";
import { BatchStatus, ROLES } from "../utils/constants";
import { DAY, batchFixture, deployCoreFixture } from "./fixture";

describe("BatchRegistry", function () {
  describe("products", function () {
    it("has the four demo products, ids starting at 1", async function () {
      const { batches } = await loadFixture(deployCoreFixture);
      expect(await batches.read.productCount()).to.equal(4n);
      const chicken = await batches.read.getProduct([1n]);
      expect(chicken.name).to.equal("Chicken fillet");
      expect(chicken.unit).to.equal("case");
    });

    it("only the admin can register products", async function () {
      const { batches, supplier } = await loadFixture(deployCoreFixture);
      await expect(
        batches.write.registerProduct(["Onion", "kg"], { account: supplier.account })
      ).to.be.rejectedWith("Unauthorized");
    });
  });

  describe("registerBatch", function () {
    it("stores the batch and emits BatchRegistered", async function () {
      const { batches, supplier, batchId, dataHash } = await loadFixture(batchFixture);

      const batch = await batches.read.getBatch([batchId]);
      expect(batch.lotCode).to.equal("CHK-2026-0001");
      expect(batch.supplier).to.equal(getAddress(supplier.account.address));
      expect(batch.quantity).to.equal(100n);
      expect(batch.status).to.equal(BatchStatus.Active);
      expect(batch.dataHash).to.equal(dataHash);
      expect(batch.registrationHash).to.not.equal(zeroHash);
      expect(await batches.read.getBatchIdByLotCode(["CHK-2026-0001"])).to.equal(batchId);

      const events = await batches.getEvents.BatchRegistered();
      expect(events).to.have.lengthOf(1);
      expect(events[0].args.batchId).to.equal(batchId);
    });

    it("rejects a duplicate lot code", async function () {
      const { batches, supplier } = await loadFixture(batchFixture);
      const now = BigInt(await time.latest());
      await expect(
        batches.write.registerBatch([1n, "CHK-2026-0001", 50n, now - DAY, now + DAY, zeroHash], {
          account: supplier.account,
        })
      ).to.be.rejectedWith("DuplicateLotCode");
    });

    it("rejects zero quantity, bad dates and unknown products", async function () {
      const { batches, supplier } = await loadFixture(deployCoreFixture);
      const now = BigInt(await time.latest());
      const as = { account: supplier.account };

      await expect(
        batches.write.registerBatch([1n, "LOT-A", 0n, now - DAY, now + DAY, zeroHash], as)
      ).to.be.rejectedWith("InvalidQuantity");
      await expect(
        batches.write.registerBatch([1n, "LOT-B", 10n, now - DAY, now - 1n, zeroHash], as) // already expired
      ).to.be.rejectedWith("InvalidDates");
      await expect(
        batches.write.registerBatch([1n, "LOT-C", 10n, now + DAY, now + 2n * DAY, zeroHash], as) // produced in future
      ).to.be.rejectedWith("InvalidDates");
      await expect(
        batches.write.registerBatch([99n, "LOT-D", 10n, now - DAY, now + DAY, zeroHash], as)
      ).to.be.rejectedWith("ProductNotFound");
    });

    it("rejects a missing production date and an empty data hash", async function () {
      const { batches, supplier } = await loadFixture(deployCoreFixture);
      const now = BigInt(await time.latest());
      const as = { account: supplier.account };
      const hash = keccak256(toBytes("record"));

      await expect(
        batches.write.registerBatch([1n, "LOT-G", 10n, 0n, now + DAY, hash], as)
      ).to.be.rejectedWith("InvalidDates");
      await expect(
        batches.write.registerBatch([1n, "LOT-H", 10n, now - DAY, now + DAY, zeroHash], as)
      ).to.be.rejectedWith("EmptyField");
    });

    it("only suppliers can register batches (also after their role is revoked)", async function () {
      const { access, batches, supplier, dc } = await loadFixture(deployCoreFixture);
      const now = BigInt(await time.latest());

      await expect(
        batches.write.registerBatch([1n, "LOT-E", 10n, now - DAY, now + DAY, zeroHash], { account: dc.account })
      ).to.be.rejectedWith("Unauthorized");

      await access.write.revokeRole([ROLES.SUPPLIER, supplier.account.address]);
      await expect(
        batches.write.registerBatch([1n, "LOT-F", 10n, now - DAY, now + DAY, zeroHash], { account: supplier.account })
      ).to.be.rejectedWith("Unauthorized");
    });
  });

  describe("updateBatchStatus", function () {
    it("lets the quality officer put a batch on hold", async function () {
      const { batches, qualityOfficer, batchId } = await loadFixture(batchFixture);
      await batches.write.updateBatchStatus([batchId, BatchStatus.OnHold, "Supplier recall notice"], {
        account: qualityOfficer.account,
      });
      expect((await batches.read.getBatch([batchId])).status).to.equal(BatchStatus.OnHold);
      expect(await batches.read.isActive([batchId])).to.equal(false);
    });

    it("rejects other roles and unchanged status", async function () {
      const { batches, supplier, qualityOfficer, batchId } = await loadFixture(batchFixture);
      await expect(
        batches.write.updateBatchStatus([batchId, BatchStatus.OnHold, "x"], { account: supplier.account })
      ).to.be.rejectedWith("Unauthorized");
      await expect(
        batches.write.updateBatchStatus([batchId, BatchStatus.Active, "x"], { account: qualityOfficer.account })
      ).to.be.rejectedWith("StatusUnchanged");
    });

    it("lets a hold be released, but a withdrawal is final", async function () {
      const { batches, qualityOfficer, batchId } = await loadFixture(batchFixture);
      const as = { account: qualityOfficer.account };

      await batches.write.updateBatchStatus([batchId, BatchStatus.OnHold, "Lab test pending"], as);
      await batches.write.updateBatchStatus([batchId, BatchStatus.Active, "Lab test passed"], as);
      expect(await batches.read.isActive([batchId])).to.equal(true);

      await batches.write.updateBatchStatus([batchId, BatchStatus.Withdrawn, "Salmonella confirmed"], as);
      await expect(
        batches.write.updateBatchStatus([batchId, BatchStatus.Active, "Undo"], as)
      ).to.be.rejectedWith("AlreadyWithdrawn");
      expect((await batches.read.getBatch([batchId])).status).to.equal(BatchStatus.Withdrawn);
    });

    it("reverts for an unknown batch", async function () {
      const { batches } = await loadFixture(deployCoreFixture);
      await expect(batches.read.getBatch([5n])).to.be.rejectedWith("BatchNotFound");
    });
  });
});
