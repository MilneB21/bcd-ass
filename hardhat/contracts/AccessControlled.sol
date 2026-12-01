// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessRegistry} from "./AccessRegistry.sol";

/**
 * @title AccessControlled
 * @notice Base contract that lets any Group 7 contract check roles held in the
 *         shared AccessRegistry. BatchRegistry and CustodyLedger inherit it, and
 *         Member 4's EvidenceRegistry and WithdrawalManager can inherit it too:
 *
 *             contract EvidenceRegistry is AccessControlled {
 *                 constructor(address registry) AccessControlled(registry) {}
 *                 function registerDocument(...) external onlyRole(Roles.QUALITY_OFFICER) { ... }
 *             }
 */
abstract contract AccessControlled {
    AccessRegistry public immutable accessRegistry;

    error Unauthorized(address account, bytes32 role);
    error ZeroRegistryAddress();

    constructor(address registry) {
        if (registry == address(0)) revert ZeroRegistryAddress();
        accessRegistry = AccessRegistry(registry);
    }

    modifier onlyRole(bytes32 role) {
        if (!accessRegistry.hasRole(role, msg.sender)) revert Unauthorized(msg.sender, role);
        _;
    }

    function _hasRole(bytes32 role, address account) internal view returns (bool) {
        return accessRegistry.hasRole(role, account);
    }
}
