import { expect } from "chai";
import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox-viem/network-helpers";
import { getAddress, zeroAddress } from "viem";
import { BatchStatus, ROLES } from "../utils/constants";
import { atDistributionCentreFixture, batchFixture, DAY, docHash } from "./fixture";

async function twoRestaurantsFixture() {
  const f = await atDistributionCentreFixture();
  const due = BigInt(await time.latest()) + DAY;

  // Restaurant A receives 60 cases; Restaurant B is still in transit with 40.
  await f.ledger.write.createTransfer(
    [f.batchId, f.restaurantA.account.address, 60n, due, docHash("restaurant-a"), zeroAddress],
    { account: f.dc.account }
  );
  await f.ledger.write.confirmReceipt([2n], { account: f.restaurantA.account });
  await f.ledger.write.createTransfer(
    [f.batchId, f.restaurantB.account.address, 40n, due, docHash("restaurant-b"), zeroAddress],
    { account: f.dc.account }
  );
  return f;
}

describe("WithdrawalManager (Member 4, Feature 5)", function () {
  it("deployment gives the manager the role needed for atomic batch-status changes", async function () {
    const { access, withdrawal } = await loadFixture(batchFixture);
    expect(await access.read.hasRole([ROLES.QUALITY_OFFICER, withdrawal.address])).to.equal(true);
  });

  it("lets a quality officer place and release a temporary hold", async function () {
    const { withdrawal, batches, qualityOfficer, batchId } = await loadFixture(batchFixture);
    const as = { account: qualityOfficer.account };

    await withdrawal.write.placeHold([batchId, "Temperature investigation"], as);
    expect((await batches.read.getBatch([batchId])).status).to.equal(BatchStatus.OnHold);
    await withdrawal.write.releaseHold([batchId, "Investigation passed"], as);
    expect((await batches.read.getBatch([batchId])).status).to.equal(BatchStatus.Active);
  });

  it("issues a withdrawal atomically and snapshots both restaurants, including in-transit stock", async function () {
    const f = await loadFixture(twoRestaurantsFixture);
    await f.withdrawal.write.issueWithdrawal([f.batchId, "Unsafe ingredient sample"], {
      account: f.qualityOfficer.account,
    });

    expect((await f.batches.read.getBatch([f.batchId])).status).to.equal(BatchStatus.Withdrawn);
    const notice = await f.withdrawal.read.getWithdrawal([1n]);
    expect(notice.batchId).to.equal(f.batchId);
    expect(notice.reason).to.equal("Unsafe ingredient sample");
    expect(notice.issuedBy).to.equal(getAddress(f.qualityOfficer.account.address));
    expect(notice.acknowledgedCount).to.equal(0n);
    expect(notice.closedAt).to.equal(0n);
    expect(await f.withdrawal.read.withdrawalIdByBatch([f.batchId])).to.equal(1n);

    const expected = [getAddress(f.restaurantA.account.address), getAddress(f.restaurantB.account.address)];
    expect(await f.withdrawal.read.getWithdrawalRecipients([1n])).to.deep.equal(expected);
    expect(await f.withdrawal.read.getPendingRecipients([1n])).to.deep.equal(expected);
    expect(await f.withdrawal.read.isWithdrawalRecipient([1n, f.restaurantB.account.address])).to.equal(true);
  });

  it("blocks new dispatch and usage after the batch is withdrawn", async function () {
    const f = await loadFixture(twoRestaurantsFixture);
    await f.withdrawal.write.issueWithdrawal([f.batchId, "Unsafe"], { account: f.qualityOfficer.account });
    const due = BigInt(await time.latest()) + DAY;
    await expect(
      f.ledger.write.createTransfer(
        [f.batchId, f.restaurantA.account.address, 1n, due, docHash("too-late"), zeroAddress],
        { account: f.dc.account }
      )
    ).to.be.rejectedWith("BatchNotActive");
    await expect(
      f.ledger.write.recordUsage([f.batchId, 1n, "Prepare food"], { account: f.restaurantA.account })
    ).to.be.rejectedWith("BatchNotActive");
  });

  it("tracks acknowledgements and refuses closure until all notified restaurants confirm", async function () {
    const f = await loadFixture(twoRestaurantsFixture);
    await f.withdrawal.write.issueWithdrawal([f.batchId, "Supplier recall"], { account: f.qualityOfficer.account });
    await f.withdrawal.write.acknowledgeWithdrawal([1n], { account: f.restaurantA.account });

    expect((await f.withdrawal.read.getWithdrawal([1n])).acknowledgedCount).to.equal(1n);
    expect(await f.withdrawal.read.acknowledgedAt([1n, f.restaurantA.account.address])).to.not.equal(0n);
    expect(await f.withdrawal.read.getPendingRecipients([1n])).to.deep.equal([getAddress(f.restaurantB.account.address)]);
    await expect(
      f.withdrawal.write.closeWithdrawal([1n], { account: f.qualityOfficer.account })
    ).to.be.rejectedWith("OutstandingAcknowledgements");

    await f.withdrawal.write.acknowledgeWithdrawal([1n], { account: f.restaurantB.account });
    await f.withdrawal.write.closeWithdrawal([1n], { account: f.qualityOfficer.account });
    expect((await f.withdrawal.read.getWithdrawal([1n])).closedAt).to.not.equal(0n);
    expect(await f.withdrawal.read.getPendingRecipients([1n])).to.deep.equal([]);
    expect((await f.batches.read.getBatch([f.batchId])).status).to.equal(BatchStatus.Withdrawn);
  });

  it("rejects duplicate acknowledgements and duplicate withdrawal notices", async function () {
    const f = await loadFixture(twoRestaurantsFixture);
    await f.withdrawal.write.issueWithdrawal([f.batchId, "Unsafe"], { account: f.qualityOfficer.account });
    await expect(
      f.withdrawal.write.issueWithdrawal([f.batchId, "Again"], { account: f.qualityOfficer.account })
    ).to.be.rejectedWith("WithdrawalAlreadyIssued");
    await f.withdrawal.write.acknowledgeWithdrawal([1n], { account: f.restaurantA.account });
    await expect(
      f.withdrawal.write.acknowledgeWithdrawal([1n], { account: f.restaurantA.account })
    ).to.be.rejectedWith("AlreadyAcknowledged");
  });

  it("rejects a restaurant that was never on the recipient list", async function () {
    const f = await loadFixture(twoRestaurantsFixture);
    await f.access.write.registerOrganisation(
      [f.outsider.account.address, "Restaurant C", "Demo", ROLES.RESTAURANT],
      { account: f.admin.account }
    );
    await f.withdrawal.write.issueWithdrawal([f.batchId, "Unsafe"], { account: f.qualityOfficer.account });
    await expect(
      f.withdrawal.write.acknowledgeWithdrawal([1n], { account: f.outsider.account })
    ).to.be.rejectedWith("NotNotifiedRestaurant");
  });

  it("enforces quality officer and restaurant permissions", async function () {
    const f = await loadFixture(twoRestaurantsFixture);
    await expect(
      f.withdrawal.write.issueWithdrawal([f.batchId, "Unsafe"], { account: f.supplier.account })
    ).to.be.rejectedWith("Unauthorized");
    await expect(
      f.withdrawal.write.placeHold([f.batchId, "test"], { account: f.supplier.account })
    ).to.be.rejectedWith("Unauthorized");
    await f.withdrawal.write.issueWithdrawal([f.batchId, "Unsafe"], { account: f.qualityOfficer.account });
    await expect(
      f.withdrawal.write.acknowledgeWithdrawal([1n], { account: f.supplier.account })
    ).to.be.rejectedWith("Unauthorized");
    await expect(
      f.withdrawal.write.closeWithdrawal([1n], { account: f.dc.account })
    ).to.be.rejectedWith("Unauthorized");
  });

  it("validates reasons and batch IDs", async function () {
    const f = await loadFixture(batchFixture);
    const as = { account: f.qualityOfficer.account };
    await expect(f.withdrawal.write.issueWithdrawal([99n, "Unknown"], as)).to.be.rejectedWith("BatchNotFound");
    await expect(f.withdrawal.write.issueWithdrawal([f.batchId, ""], as)).to.be.rejectedWith("EmptyReason");
    await expect(f.withdrawal.write.placeHold([f.batchId, ""], as)).to.be.rejectedWith("EmptyReason");
    await expect(f.withdrawal.write.releaseHold([f.batchId, ""], as)).to.be.rejectedWith("EmptyReason");
    await expect(f.withdrawal.read.getWithdrawal([0n])).to.be.rejectedWith("WithdrawalNotFound");
  });

  it("can close an empty-recipient withdrawal without pretending restaurants were notified", async function () {
    const f = await loadFixture(batchFixture);
    const as = { account: f.qualityOfficer.account };
    await f.withdrawal.write.issueWithdrawal([f.batchId, "Supplier-only recall"], as);
    expect(await f.withdrawal.read.getWithdrawalRecipients([1n])).to.deep.equal([]);
    await f.withdrawal.write.closeWithdrawal([1n], as);
    await expect(f.withdrawal.write.closeWithdrawal([1n], as)).to.be.rejectedWith("WithdrawalAlreadyClosed");
  });

  it("does not release withdrawn goods even after closing notifications", async function () {
    const f = await loadFixture(batchFixture);
    const as = { account: f.qualityOfficer.account };
    await f.withdrawal.write.issueWithdrawal([f.batchId, "Recall"], as);
    await f.withdrawal.write.closeWithdrawal([1n], as);
    await expect(f.withdrawal.write.releaseHold([f.batchId, "Done"], as)).to.be.rejectedWith("AlreadyWithdrawn");
  });

  it("can issue notifications if the batch was already manually marked withdrawn", async function () {
    const f = await loadFixture(twoRestaurantsFixture);
    await f.batches.write.updateBatchStatus([f.batchId, BatchStatus.Withdrawn, "Emergency hold"], {
      account: f.qualityOfficer.account,
    });
    await f.withdrawal.write.issueWithdrawal([f.batchId, "Recall details"], { account: f.qualityOfficer.account });
    expect((await f.withdrawal.read.getWithdrawal([1n])).batchId).to.equal(f.batchId);
  });

  it("rejects acknowledgement after a completed empty-recipient withdrawal", async function () {
    const f = await loadFixture(batchFixture);
    const as = { account: f.qualityOfficer.account };
    await f.withdrawal.write.issueWithdrawal([f.batchId, "Recall"], as);
    await f.withdrawal.write.closeWithdrawal([1n], as);
    await expect(
      f.withdrawal.write.acknowledgeWithdrawal([1n], { account: f.restaurantA.account })
    ).to.be.rejectedWith("WithdrawalAlreadyClosed");
  });
});
