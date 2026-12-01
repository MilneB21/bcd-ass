// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Roles} from "./Roles.sol";

/**
 * @title AccessRegistry
 * @notice Registers each supply chain organisation against a wallet address and
 *         gives it one role (proposal section 5.2.1). Every other Group 7 contract
 *         asks this registry "does this wallet hold role X?", so a request that
 *         bypasses the frontend is still rejected on chain.
 *
 *         Roles: admin, supplier, distribution centre, restaurant, quality officer, auditor,
 *         transporter (updates shipment status, proposal section 1.3).
 *
 *         Roles only change through registerOrganisation, assignRole and revokeRole, so the
 *         organisation record always matches what the contracts enforce. OpenZeppelin's
 *         grantRole and renounceRole are disabled.
 */
contract AccessRegistry is AccessControl {
    // Exposed so the frontend can read role ids instead of hard-coding them.
    bytes32 public constant SUPPLIER_ROLE = Roles.SUPPLIER;
    bytes32 public constant DISTRIBUTION_CENTRE_ROLE = Roles.DISTRIBUTION_CENTRE;
    bytes32 public constant RESTAURANT_ROLE = Roles.RESTAURANT;
    bytes32 public constant QUALITY_OFFICER_ROLE = Roles.QUALITY_OFFICER;
    bytes32 public constant AUDITOR_ROLE = Roles.AUDITOR;
    bytes32 public constant TRANSPORTER_ROLE = Roles.TRANSPORTER;

    struct Organisation {
        string name;
        string location;
        bytes32 role; // the organisation's main role
        uint64 registeredAt; // 0 means "not registered"
    }

    mapping(address => Organisation) private _organisations;
    address[] private _accounts;

    event OrganisationRegistered(address indexed account, bytes32 indexed role, string name, string location);
    event OrganisationRoleChanged(address indexed account, bytes32 indexed previousRole, bytes32 indexed newRole);

    error ZeroAddress();
    error EmptyName();
    error AlreadyRegistered(address account);
    error NotRegistered(address account);
    error InvalidRole(bytes32 role);
    error CannotRemoveOwnAdmin();
    error UseRegistryFunctions();

    constructor(address admin) {
        if (admin == address(0)) revert ZeroAddress();
        _register(admin, "Administrator", "Head office", Roles.ADMIN);
    }

    // ------------------------------------------------------------------
    // Admin actions
    // ------------------------------------------------------------------

    /// @notice Register a new organisation and grant it a role.
    function registerOrganisation(
        address account,
        string calldata name,
        string calldata location,
        bytes32 role
    ) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (account == address(0)) revert ZeroAddress();
        if (bytes(name).length == 0) revert EmptyName();
        if (_organisations[account].registeredAt != 0) revert AlreadyRegistered(account);
        if (!isKnownRole(role)) revert InvalidRole(role);
        _register(account, name, location, role);
    }

    /**
     * @notice Move a registered organisation to a different role (old role is removed).
     *         Calling it with the organisation's current role re-activates a revoked organisation.
     */
    function assignRole(address account, bytes32 newRole) external onlyRole(DEFAULT_ADMIN_ROLE) {
        Organisation storage org = _organisations[account];
        if (org.registeredAt == 0) revert NotRegistered(account);
        if (!isKnownRole(newRole)) revert InvalidRole(newRole);
        bytes32 previousRole = org.role;
        if (account == msg.sender && previousRole == DEFAULT_ADMIN_ROLE && newRole != DEFAULT_ADMIN_ROLE) {
            revert CannotRemoveOwnAdmin();
        }

        _revokeRole(previousRole, account);
        _grantRole(newRole, account);
        org.role = newRole;

        emit OrganisationRoleChanged(account, previousRole, newRole);
    }

    /// @notice Remove a role (the organisation becomes inactive). Only the admin can call this.
    function revokeRole(bytes32 role, address account) public override {
        if (role == DEFAULT_ADMIN_ROLE && account == msg.sender) revert CannotRemoveOwnAdmin();
        super.revokeRole(role, account);
    }

    /// @dev Disabled: use registerOrganisation or assignRole so the organisation record stays in sync.
    function grantRole(bytes32, address) public pure override {
        revert UseRegistryFunctions();
    }

    /// @dev Disabled: the admin removes roles with revokeRole.
    function renounceRole(bytes32, address) public pure override {
        revert UseRegistryFunctions();
    }

    // ------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------

    /// @notice Returns an empty struct (registeredAt == 0) for unknown accounts.
    function getOrganisation(address account) external view returns (Organisation memory) {
        return _organisations[account];
    }

    function isRegistered(address account) external view returns (bool) {
        return _organisations[account].registeredAt != 0;
    }

    /// @notice True while the organisation still holds its main role.
    function isActive(address account) external view returns (bool) {
        Organisation storage org = _organisations[account];
        return org.registeredAt != 0 && hasRole(org.role, account);
    }

    function getOrganisationAccounts() external view returns (address[] memory) {
        return _accounts;
    }

    function organisationCount() external view returns (uint256) {
        return _accounts.length;
    }

    function isKnownRole(bytes32 role) public pure returns (bool) {
        return
            role == Roles.ADMIN ||
            role == Roles.SUPPLIER ||
            role == Roles.DISTRIBUTION_CENTRE ||
            role == Roles.RESTAURANT ||
            role == Roles.QUALITY_OFFICER ||
            role == Roles.AUDITOR ||
            role == Roles.TRANSPORTER;
    }

    // ------------------------------------------------------------------
    // Internal
    // ------------------------------------------------------------------

    function _register(address account, string memory name, string memory location, bytes32 role) private {
        _organisations[account] = Organisation(name, location, role, uint64(block.timestamp));
        _accounts.push(account);
        _grantRole(role, account);
        emit OrganisationRegistered(account, role, name, location);
    }
}
