import { expect } from "chai";
import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox-viem/network-helpers";
import { getAddress, zeroAddress } from "viem";
import { BatchStatus, EventType, ExceptionType, ROLES, ShipmentStage, TransferStatus } from "../utils/constants";
import { hashCustodyEvent } from "../utils/hashEvent";
import { DAY, HOUR, atDistributionCentreFixture, batchFixture, docHash } from "./fixture";

describe("CustodyLedger", function () {
  describe("first milestone + F1: supplier -> DC -> two restaurants", function () {
    it("moves stock through the chain and traces the batch to both restaurants", async function () {
      const { ledger, batchId, supplier, dc, restaurantA, restaurantB } = await loadFixture(batchFixture);
      const now = BigInt(await time.latest());

      // Supplier holds the full batch before anything moves
      expect(await ledger.read.balanceOf([batchId, supplier.account.address])).to.equal(100n);

      // Supplier -> DC
      await ledger.write.createTransfer([batchId, dc.account.address, 100n, now + DAY, docHash("dn-1"), zeroAddress], {
        account: supplier.account,
      });
      expect(await ledger.read.balanceOf([batchId, supplier.account.address])).to.equal(0n);
      expect(await ledger.read.balanceOf([batchId, dc.account.address])).to.equal(0n); // still in transit
      await ledger.write.confirmReceipt([1n], { account: dc.account });
      expect(await ledger.read.balanceOf([batchId, dc.account.address])).to.equal(100n);

      // DC -> Restaurant A (40) and Restaurant B (60)
      await ledger.write.createTransfer([batchId, restaurantA.account.address, 40n, now + DAY, docHash("dn-2"), zeroAddress], {
        account: dc.account,
      });
      await ledger.write.createTransfer([batchId, restaurantB.account.address, 60n, now + DAY, docHash("dn-3"), zeroAddress], {
        account: dc.account,
      });
      await ledger.write.confirmReceipt([2n], { account: restaurantA.account });
      await ledger.write.confirmReceipt([3n], { account: restaurantB.account });

      expect(await ledger.read.balanceOf([batchId, restaurantA.account.address])).to.equal(40n);
      expect(await ledger.read.balanceOf([batchId, restaurantB.account.address])).to.equal(60n);

      // F1: one query gives every restaurant holding the batch
      const recipients = await ledger.read.getBatchRecipients([batchId]);
      expect(recipients).to.deep.equal([getAddress(restaurantA.account.address), getAddress(restaurantB.account.address)]);
      expect(await ledger.read.getBatchTransfers([batchId])).to.deep.equal([1n, 2n, 3n]);
      expect(await ledger.read.getIncomingTransfers([restaurantA.account.address])).to.deep.equal([2n]);
      expect(await ledger.read.getOutgoingTransfers([dc.account.address])).to.deep.equal([2n, 3n]);

      const t = await ledger.read.getTransfer([2n]);
      expect(t.status).to.equal(TransferStatus.Received);
      expect(t.quantityAccepted).to.equal(40n);
    });
  });

  describe("F2: dispatch and receipt quantity reconciliation", function () {
    it("flags 90 received against 100 dispatched and keeps it out of stock until corrected", async function () {
      const { ledger, batchId, supplier, dc } = await loadFixture(batchFixture);
      const now = BigInt(await time.latest());
      await ledger.write.createTransfer([batchId, dc.account.address, 100n, now + DAY, docHash("dn"), zeroAddress], {
        account: supplier.account,
      });

      await ledger.write.disputeReceipt([1n, 90n, "Counted 90 cases, 10 missing"], { account: dc.account });
      let t = await ledger.read.getTransfer([1n]);
      expect(t.status).to.equal(TransferStatus.Disputed);
      expect(t.quantitySent).to.equal(100n);
      expect(t.quantityReported).to.equal(90n);
      expect(await ledger.read.balanceOf([batchId, dc.account.address])).to.equal(0n); // excluded from stock

      // Supplier acknowledges the shortfall
      await ledger.write.recordCorrection([1n, 90n, "Confirmed short-loaded at warehouse"], {
        account: supplier.account,
      });
      t = await ledger.read.getTransfer([1n]);
      expect(t.status).to.equal(TransferStatus.Resolved);
      expect(t.quantitySent).to.equal(100n); // original figure kept
      expect(t.quantityAccepted).to.equal(90n);
      expect(await ledger.read.balanceOf([batchId, dc.account.address])).to.equal(90n);
      expect(await ledger.read.writtenOff([batchId])).to.equal(10n);

      const [found, correction] = await ledger.read.getCorrection([1n]);
      expect(found).to.equal(true);
      expect(correction.reportedQuantity).to.equal(90n);
      expect(correction.recordedBy).to.equal(getAddress(supplier.account.address));
    });

    it("lets a quality officer settle a dispute, but not an unrelated account", async function () {
      const { ledger, batchId, supplier, dc, qualityOfficer, restaurantA } = await loadFixture(batchFixture);
      const now = BigInt(await time.latest());
      await ledger.write.createTransfer([batchId, dc.account.address, 100n, now + DAY, docHash("dn"), zeroAddress], {
        account: supplier.account,
      });
      await ledger.write.disputeReceipt([1n, 90n, "Short"], { account: dc.account });

      await expect(
        ledger.write.recordCorrection([1n, 100n, "I say so"], { account: restaurantA.account })
      ).to.be.rejectedWith("NotSenderOrQualityOfficer");
      await expect(
        ledger.write.recordCorrection([1n, 101n, "Too many"], { account: qualityOfficer.account })
      ).to.be.rejectedWith("InvalidQuantity");

      await ledger.write.recordCorrection([1n, 100n, "CCTV shows 100 unloaded; recount error"], {
        account: qualityOfficer.account,
      });
      expect(await ledger.read.balanceOf([batchId, dc.account.address])).to.equal(100n);
    });

    it("the sender can only acknowledge the receiver's count, not overrule it", async function () {
      const { ledger, batchId, supplier, dc } = await loadFixture(batchFixture);
      const now = BigInt(await time.latest());
      await ledger.write.createTransfer([batchId, dc.account.address, 100n, now + DAY, docHash("dn"), zeroAddress], {
        account: supplier.account,
      });
      await ledger.write.disputeReceipt([1n, 90n, "Counted 90"], { account: dc.account });

      const as = { account: supplier.account };
      await expect(ledger.write.recordCorrection([1n, 100n, "I say 100"], as)).to.be.rejectedWith("InvalidQuantity");
      await expect(ledger.write.recordCorrection([1n, 0n, "Nothing arrived"], as)).to.be.rejectedWith("InvalidQuantity");
      expect((await ledger.read.getTransfer([1n])).status).to.equal(TransferStatus.Disputed);
      expect((await ledger.read.getCorrection([1n]))[0]).to.equal(false);
    });

    it("rejects a dispute that is not a shortfall, and a second receipt", async function () {
      const { ledger, batchId, supplier, dc } = await loadFixture(batchFixture);
      const now = BigInt(await time.latest());
      await ledger.write.createTransfer([batchId, dc.account.address, 100n, now + DAY, docHash("dn"), zeroAddress], {
        account: supplier.account,
      });
      await expect(ledger.write.disputeReceipt([1n, 100n, "Same"], { account: dc.account })).to.be.rejectedWith(
        "InvalidQuantity"
      );
      await ledger.write.confirmReceipt([1n], { account: dc.account });
      await expect(ledger.write.confirmReceipt([1n], { account: dc.account })).to.be.rejectedWith("WrongStatus");
      await expect(ledger.write.disputeReceipt([1n, 50n, "Late"], { account: dc.account })).to.be.rejectedWith(
        "WrongStatus"
      );
    });

    it("records restaurant usage and blocks using more than is held", async function () {
      const { ledger, batchId, dc, restaurantA } = await loadFixture(atDistributionCentreFixture);
      const now = BigInt(await time.latest());
      await ledger.write.createTransfer([batchId, restaurantA.account.address, 40n, now + DAY, docHash("dn"), zeroAddress], {
        account: dc.account,
      });
      await ledger.write.confirmReceipt([2n], { account: restaurantA.account });

      await ledger.write.recordUsage([batchId, 15n, "Lunch service"], { account: restaurantA.account });
      expect(await ledger.read.balanceOf([batchId, restaurantA.account.address])).to.equal(25n);
      expect(await ledger.read.usedQuantity([batchId, restaurantA.account.address])).to.equal(15n);

      await expect(
        ledger.write.recordUsage([batchId, 26n, "Too much"], { account: restaurantA.account })
      ).to.be.rejectedWith("InsufficientBalance");
      await expect(ledger.write.recordUsage([batchId, 1n, "Not a restaurant"], { account: dc.account })).to.be.rejectedWith(
        "Unauthorized"
      );
    });
  });

  describe("F3: custody handover rules and delivery exceptions", function () {
    it("only allows supplier -> DC and DC -> restaurant routes", async function () {
      const { access, ledger, batchId, supplier, dc, restaurantA, restaurantB, auditor } = await loadFixture(
        atDistributionCentreFixture
      );
      const now = BigInt(await time.latest());
      const args = (to: `0x${string}`) => [batchId, to, 1n, now + DAY, docHash("x"), zeroAddress] as const;

      // a restaurant cannot dispatch
      await expect(
        ledger.write.createTransfer(args(restaurantB.account.address), { account: restaurantA.account })
      ).to.be.rejectedWith("NotDispatcher");
      // a DC cannot send to an auditor or to itself
      await expect(ledger.write.createTransfer(args(auditor.account.address), { account: dc.account })).to.be.rejectedWith(
        "InvalidRoute"
      );
      await expect(ledger.write.createTransfer(args(dc.account.address), { account: dc.account })).to.be.rejectedWith(
        "InvalidRoute"
      );
      // a supplier cannot skip the DC
      await expect(
        ledger.write.createTransfer(args(restaurantA.account.address), { account: supplier.account })
      ).to.be.rejectedWith("InvalidRoute");
      // DC -> DC is not part of the proposal's flow
      await access.write.assignRole([restaurantB.account.address, ROLES.DISTRIBUTION_CENTRE]);
      await expect(
        ledger.write.createTransfer(args(restaurantB.account.address), { account: dc.account })
      ).to.be.rejectedWith("InvalidRoute");
    });

    it("blocks dispatch above the confirmed balance, zero quantity and past deadlines", async function () {
      const { ledger, batchId, dc, restaurantA } = await loadFixture(atDistributionCentreFixture);
      const now = BigInt(await time.latest());
      const to = restaurantA.account.address;

      await expect(
        ledger.write.createTransfer([batchId, to, 101n, now + DAY, docHash("x"), zeroAddress], { account: dc.account })
      ).to.be.rejectedWith("InsufficientBalance");
      await expect(
        ledger.write.createTransfer([batchId, to, 0n, now + DAY, docHash("x"), zeroAddress], { account: dc.account })
      ).to.be.rejectedWith("InvalidQuantity");
      await expect(
        ledger.write.createTransfer([batchId, to, 10n, now - 1n, docHash("x"), zeroAddress], { account: dc.account })
      ).to.be.rejectedWith("InvalidDeadline");
    });

    it("only the receiver can sign the receipt", async function () {
      const { ledger, batchId, dc, restaurantA, restaurantB } = await loadFixture(atDistributionCentreFixture);
      const now = BigInt(await time.latest());
      await ledger.write.createTransfer([batchId, restaurantA.account.address, 10n, now + DAY, docHash("x"), zeroAddress], {
        account: dc.account,
      });
      await expect(ledger.write.confirmReceipt([2n], { account: restaurantB.account })).to.be.rejectedWith("NotReceiver");
      await expect(ledger.write.confirmReceipt([99n], { account: restaurantA.account })).to.be.rejectedWith(
        "TransferNotFound"
      );
    });

    it("flags a delivery as delayed only after the agreed deadline; late receipt still works", async function () {
      const { ledger, batchId, dc, restaurantA, qualityOfficer, outsider } = await loadFixture(
        atDistributionCentreFixture
      );
      const now = BigInt(await time.latest());
      await ledger.write.createTransfer([batchId, restaurantA.account.address, 40n, now + 2n * HOUR, docHash("x"), zeroAddress], {
        account: dc.account,
      });

      expect(await ledger.read.isOverdue([2n])).to.equal(false);
      await expect(
        ledger.write.flagException([2n, ExceptionType.Delayed, "Truck not here"], { account: restaurantA.account })
      ).to.be.rejectedWith("NotOverdue");

      await time.increase(3 * 3600);
      expect(await ledger.read.isOverdue([2n])).to.equal(true);

      await expect(
        ledger.write.flagException([2n, ExceptionType.Delayed, "Not my delivery"], { account: outsider.account })
      ).to.be.rejectedWith("NotTransferParty");

      await ledger.write.flagException([2n, ExceptionType.Delayed, "Truck 1h late, no update"], {
        account: restaurantA.account,
      });
      await ledger.write.flagException([2n, ExceptionType.Missing, "Escalated by QA"], {
        account: qualityOfficer.account,
      });
      const exceptions = await ledger.read.getExceptions([2n]);
      expect(exceptions).to.have.lengthOf(2);
      expect(exceptions[0].exceptionType).to.equal(ExceptionType.Delayed);
      expect((await ledger.read.getTransfer([2n])).exceptionCount).to.equal(2);

      // the truck finally arrives
      await ledger.write.confirmReceipt([2n], { account: restaurantA.account });
      expect(await ledger.read.isOverdue([2n])).to.equal(false);
      expect(await ledger.read.balanceOf([batchId, restaurantA.account.address])).to.equal(40n);
    });

    it("allows damage or temperature exceptions at any time", async function () {
      const { ledger, batchId, dc, restaurantA } = await loadFixture(atDistributionCentreFixture);
      const now = BigInt(await time.latest());
      await ledger.write.createTransfer([batchId, restaurantA.account.address, 40n, now + DAY, docHash("x"), zeroAddress], {
        account: dc.account,
      });
      await ledger.write.confirmReceipt([2n], { account: restaurantA.account });
      await ledger.write.flagException([2n, ExceptionType.TemperatureBreach, "Arrived at 9C"], {
        account: restaurantA.account,
      });
      expect((await ledger.read.getExceptions([2n]))[0].exceptionType).to.equal(ExceptionType.TemperatureBreach);
    });
  });

  describe("transporter shipment status (proposal 1.3)", function () {
    it("lets the assigned transporter move the shipment forward, then the receiver signs", async function () {
      const { ledger, batchId, dc, restaurantA, transporter } = await loadFixture(atDistributionCentreFixture);
      const now = BigInt(await time.latest());
      await ledger.write.createTransfer(
        [batchId, restaurantA.account.address, 40n, now + DAY, docHash("dn"), transporter.account.address],
        { account: dc.account }
      );

      let t = await ledger.read.getTransfer([2n]);
      expect(t.transporter).to.equal(getAddress(transporter.account.address));
      expect(t.shipmentStage).to.equal(ShipmentStage.AwaitingPickup);
      expect(await ledger.read.getTransporterTransfers([transporter.account.address])).to.deep.equal([2n]);

      await ledger.write.updateShipmentStatus([2n, ShipmentStage.PickedUp, "Loaded at DC"], { account: transporter.account });
      await ledger.write.updateShipmentStatus([2n, ShipmentStage.Arrived, "At restaurant back door"], {
        account: transporter.account,
      });
      t = await ledger.read.getTransfer([2n]);
      expect(t.shipmentStage).to.equal(ShipmentStage.Arrived);
      expect(t.status).to.equal(TransferStatus.InTransit); // custody unchanged until the receipt is signed
      expect(await ledger.read.balanceOf([batchId, restaurantA.account.address])).to.equal(0n);

      await ledger.write.confirmReceipt([2n], { account: restaurantA.account });
      await expect(
        ledger.write.updateShipmentStatus([2n, ShipmentStage.Arrived, "again"], { account: transporter.account })
      ).to.be.rejectedWith("WrongStatus");

      const events = await ledger.read.getCustodyEvents([batchId]);
      expect(events.filter((e) => e.eventType === EventType.ShipmentUpdated)).to.have.lengthOf(2);
    });

    it("rejects other accounts, backward stages and a non-transporter assignment", async function () {
      const { ledger, batchId, dc, restaurantA, transporter, auditor } = await loadFixture(atDistributionCentreFixture);
      const now = BigInt(await time.latest());

      await expect(
        ledger.write.createTransfer(
          [batchId, restaurantA.account.address, 10n, now + DAY, docHash("dn"), auditor.account.address],
          { account: dc.account }
        )
      ).to.be.rejectedWith("InvalidTransporter");

      await ledger.write.createTransfer(
        [batchId, restaurantA.account.address, 10n, now + DAY, docHash("dn"), transporter.account.address],
        { account: dc.account }
      );
      await expect(
        ledger.write.updateShipmentStatus([2n, ShipmentStage.PickedUp, "Not mine"], { account: dc.account })
      ).to.be.rejectedWith("NotTransporter");

      await ledger.write.updateShipmentStatus([2n, ShipmentStage.OnTheWay, "On the road"], { account: transporter.account });
      await expect(
        ledger.write.updateShipmentStatus([2n, ShipmentStage.PickedUp, "Back"], { account: transporter.account })
      ).to.be.rejectedWith("InvalidStage");

      // the transporter can report damage on its own shipment
      await ledger.write.flagException([2n, ExceptionType.Damaged, "Two cases crushed"], { account: transporter.account });
      expect((await ledger.read.getTransfer([2n])).exceptionCount).to.equal(1);
    });
  });

  describe("integration with batch status (used by Member 4's withdrawals)", function () {
    it("blocks dispatch and usage of a held batch but still lets goods be received", async function () {
      const { batches, ledger, batchId, dc, restaurantA, qualityOfficer } = await loadFixture(
        atDistributionCentreFixture
      );
      const now = BigInt(await time.latest());
      await ledger.write.createTransfer([batchId, restaurantA.account.address, 40n, now + DAY, docHash("x"), zeroAddress], {
        account: dc.account,
      });

      await batches.write.updateBatchStatus([batchId, BatchStatus.OnHold, "Suspected contamination"], {
        account: qualityOfficer.account,
      });

      await expect(
        ledger.write.createTransfer([batchId, restaurantA.account.address, 10n, now + DAY, docHash("x"), zeroAddress], {
          account: dc.account,
        })
      ).to.be.rejectedWith("BatchNotActive");

      await ledger.write.confirmReceipt([2n], { account: restaurantA.account }); // goods physically arrived
      await expect(
        ledger.write.recordUsage([batchId, 1n, "Lunch"], { account: restaurantA.account })
      ).to.be.rejectedWith("BatchNotActive");

      // the restaurant is still listed for withdrawal notices
      expect(await ledger.read.getBatchRecipients([batchId])).to.deep.equal([getAddress(restaurantA.account.address)]);
    });

    it("lists a restaurant for withdrawal notices while its delivery is still in transit", async function () {
      const { batches, ledger, batchId, dc, restaurantA, restaurantB, qualityOfficer } = await loadFixture(
        atDistributionCentreFixture
      );
      const now = BigInt(await time.latest());
      await ledger.write.createTransfer([batchId, restaurantA.account.address, 40n, now + DAY, docHash("x"), zeroAddress], {
        account: dc.account,
      });
      await ledger.write.confirmReceipt([2n], { account: restaurantA.account });
      await ledger.write.createTransfer([batchId, restaurantB.account.address, 30n, now + DAY, docHash("y"), zeroAddress], {
        account: dc.account,
      }); // transfer 3: still on the road

      await batches.write.updateBatchStatus([batchId, BatchStatus.Withdrawn, "Supplier recall"], {
        account: qualityOfficer.account,
      });
      expect(await ledger.read.getBatchRecipients([batchId])).to.deep.equal([
        getAddress(restaurantA.account.address),
        getAddress(restaurantB.account.address),
      ]);

      // a withdrawn batch can't move or be used, but goods on the road can still be signed for
      await expect(
        ledger.write.createTransfer([batchId, restaurantA.account.address, 1n, now + DAY, docHash("z"), zeroAddress], {
          account: dc.account,
        })
      ).to.be.rejectedWith("BatchNotActive");
      await expect(
        ledger.write.recordUsage([batchId, 1n, "Lunch"], { account: restaurantA.account })
      ).to.be.rejectedWith("BatchNotActive");
      await ledger.write.confirmReceipt([3n], { account: restaurantB.account });
      expect(await ledger.read.balanceOf([batchId, restaurantB.account.address])).to.equal(30n);
    });
  });

  describe("tamper-evident custody history", function () {
    it("links every event to the previous one, starting from the batch registration", async function () {
      const { batches, ledger, batchId } = await loadFixture(atDistributionCentreFixture);
      const events = await ledger.read.getCustodyEvents([batchId]);
      const batch = await batches.read.getBatch([batchId]);

      expect(events.map((e) => e.eventType)).to.deep.equal([EventType.Dispatched, EventType.Received]);
      expect(events[0].prevHash).to.equal(batch.registrationHash);
      expect(events[1].prevHash).to.equal(events[0].eventHash);
      expect(await ledger.read.getLatestEventHash([batchId])).to.equal(events[1].eventHash);
    });

    it("off-chain hash formula matches the contract", async function () {
      const { ledger, batchId } = await loadFixture(atDistributionCentreFixture);
      const events = await ledger.read.getCustodyEvents([batchId]);
      for (const e of events) {
        expect(hashCustodyEvent(batchId, e)).to.equal(e.eventHash);
      }
    });

    it("verifyEvents accepts an unchanged copy and pinpoints a changed one", async function () {
      const { ledger, batchId } = await loadFixture(atDistributionCentreFixture);
      const events = await ledger.read.getCustodyEvents([batchId]);

      expect(await ledger.read.verifyEvents([batchId, events])).to.deep.equal([true, 2n]);

      const tampered = events.map((e) => ({ ...e }));
      tampered[1].quantity = 120n; // someone edits the database row
      expect(await ledger.read.verifyEvents([batchId, tampered])).to.deep.equal([false, 1n]);

      expect(await ledger.read.verifyEvents([batchId, events.slice(0, 1)])).to.deep.equal([false, 1n]); // row deleted
      expect(await ledger.read.verifyEvents([batchId, [...events, events[1]]])).to.deep.equal([false, 2n]); // row added
    });

    it("verifyEvents rejects a batch that doesn't exist", async function () {
      const { ledger } = await loadFixture(atDistributionCentreFixture);
      expect(await ledger.read.verifyEvents([99n, []])).to.deep.equal([false, 0n]);
    });
  });
});
