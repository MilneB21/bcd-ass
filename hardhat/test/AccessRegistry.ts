import { expect } from "chai";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox-viem/network-helpers";
import { getAddress, keccak256, toBytes, zeroAddress } from "viem";
import { ROLES } from "../utils/constants";
import { deployCoreFixture } from "./fixture";

describe("AccessRegistry", function () {
  it("registers the admin, seven demo organisations and the withdrawal contract", async function () {
    const { access, withdrawal, admin, supplier, dc, restaurantA, qualityOfficer, auditor, transporter } =
      await loadFixture(deployCoreFixture);

    expect(await access.read.organisationCount()).to.equal(9n);
    expect(await access.read.hasRole([ROLES.ADMIN, admin.account.address])).to.equal(true);
    expect(await access.read.hasRole([ROLES.SUPPLIER, supplier.account.address])).to.equal(true);
    expect(await access.read.hasRole([ROLES.DISTRIBUTION_CENTRE, dc.account.address])).to.equal(true);
    expect(await access.read.hasRole([ROLES.RESTAURANT, restaurantA.account.address])).to.equal(true);
    expect(await access.read.hasRole([ROLES.QUALITY_OFFICER, qualityOfficer.account.address])).to.equal(true);
    expect(await access.read.hasRole([ROLES.AUDITOR, auditor.account.address])).to.equal(true);
    expect(await access.read.hasRole([ROLES.TRANSPORTER, transporter.account.address])).to.equal(true);
    expect(await access.read.hasRole([ROLES.QUALITY_OFFICER, withdrawal.address])).to.equal(true);

    const org = await access.read.getOrganisation([supplier.account.address]);
    expect(org.name).to.equal("Demo Poultry Supplier");
    expect(org.role).to.equal(ROLES.SUPPLIER);
    expect(await access.read.isActive([supplier.account.address])).to.equal(true);
  });

  it("role ids on chain match the ids the frontend computes", async function () {
    const { access } = await loadFixture(deployCoreFixture);
    expect(await access.read.SUPPLIER_ROLE()).to.equal(ROLES.SUPPLIER);
    expect(await access.read.RESTAURANT_ROLE()).to.equal(keccak256(toBytes("RESTAURANT_ROLE")));
  });

  it("only the admin can register organisations", async function () {
    const { access, supplier, outsider } = await loadFixture(deployCoreFixture);
    await expect(
      access.write.registerOrganisation([outsider.account.address, "Fake DC", "Nowhere", ROLES.DISTRIBUTION_CENTRE], {
        account: supplier.account,
      })
    ).to.be.rejectedWith("AccessControlUnauthorizedAccount");
  });

  it("rejects duplicate, empty, zero-address and unknown-role registrations", async function () {
    const { access, supplier, outsider } = await loadFixture(deployCoreFixture);
    await expect(
      access.write.registerOrganisation([supplier.account.address, "Again", "X", ROLES.SUPPLIER])
    ).to.be.rejectedWith("AlreadyRegistered");
    await expect(
      access.write.registerOrganisation([outsider.account.address, "", "X", ROLES.SUPPLIER])
    ).to.be.rejectedWith("EmptyName");
    await expect(
      access.write.registerOrganisation([zeroAddress, "Nobody", "X", ROLES.SUPPLIER])
    ).to.be.rejectedWith("ZeroAddress");
    await expect(
      access.write.registerOrganisation([outsider.account.address, "Hacker", "X", keccak256(toBytes("OWNER_ROLE"))])
    ).to.be.rejectedWith("InvalidRole");
  });

  it("assignRole moves an organisation to a new role", async function () {
    const { access, restaurantB } = await loadFixture(deployCoreFixture);
    await access.write.assignRole([restaurantB.account.address, ROLES.DISTRIBUTION_CENTRE]);

    expect(await access.read.hasRole([ROLES.RESTAURANT, restaurantB.account.address])).to.equal(false);
    expect(await access.read.hasRole([ROLES.DISTRIBUTION_CENTRE, restaurantB.account.address])).to.equal(true);
    expect((await access.read.getOrganisation([restaurantB.account.address])).role).to.equal(ROLES.DISTRIBUTION_CENTRE);
  });

  it("revokeRole makes the organisation inactive; assignRole with the same role re-activates it", async function () {
    const { access, supplier } = await loadFixture(deployCoreFixture);
    await access.write.revokeRole([ROLES.SUPPLIER, supplier.account.address]);

    expect(await access.read.hasRole([ROLES.SUPPLIER, supplier.account.address])).to.equal(false);
    expect(await access.read.isActive([supplier.account.address])).to.equal(false);
    expect(await access.read.isRegistered([supplier.account.address])).to.equal(true);

    await access.write.assignRole([supplier.account.address, ROLES.SUPPLIER]);
    expect(await access.read.isActive([supplier.account.address])).to.equal(true);
  });

  it("lists every registered account", async function () {
    const { access, admin, supplier, auditor, transporter } = await loadFixture(deployCoreFixture);
    const accounts = await access.read.getOrganisationAccounts();
    expect(accounts).to.have.lengthOf(9); // includes Member 4's authorised contract identity
    expect(accounts[0]).to.equal(getAddress(admin.account.address)); // registered in the constructor
    // the deployment registers the demo organisations in parallel, so only membership is fixed
    for (const w of [supplier, auditor, transporter]) {
      expect(accounts).to.include(getAddress(w.account.address));
    }
  });

  it("only the admin can change roles", async function () {
    const { access, supplier, restaurantA } = await loadFixture(deployCoreFixture);
    await expect(
      access.write.assignRole([restaurantA.account.address, ROLES.SUPPLIER], { account: supplier.account })
    ).to.be.rejectedWith("AccessControlUnauthorizedAccount");
    await expect(
      access.write.revokeRole([ROLES.RESTAURANT, restaurantA.account.address], { account: supplier.account })
    ).to.be.rejectedWith("AccessControlUnauthorizedAccount");
  });

  it("the admin cannot remove its own admin role", async function () {
    const { access, admin } = await loadFixture(deployCoreFixture);
    await expect(access.write.assignRole([admin.account.address, ROLES.SUPPLIER])).to.be.rejectedWith(
      "CannotRemoveOwnAdmin"
    );
    await expect(access.write.revokeRole([ROLES.ADMIN, admin.account.address])).to.be.rejectedWith(
      "CannotRemoveOwnAdmin"
    );
    expect(await access.read.hasRole([ROLES.ADMIN, admin.account.address])).to.equal(true);
  });

  it("grantRole and renounceRole are disabled so organisation records stay in sync", async function () {
    const { access, supplier, outsider } = await loadFixture(deployCoreFixture);
    // viem's inferred write type omits these inherited overrides, although
    // both exist in the ABI and are deliberately exercised at runtime.
    const inheritedWrites = access.write as any;
    await expect(inheritedWrites.grantRole([ROLES.SUPPLIER, outsider.account.address])).to.be.rejectedWith(
      "UseRegistryFunctions"
    );
    await expect(
      inheritedWrites.renounceRole([ROLES.SUPPLIER, supplier.account.address], { account: supplier.account })
    ).to.be.rejectedWith("UseRegistryFunctions");
    expect(await access.read.hasRole([ROLES.SUPPLIER, outsider.account.address])).to.equal(false);
    expect(await access.read.isActive([supplier.account.address])).to.equal(true);
  });
});
