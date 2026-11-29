// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title Roles
 * @notice Role identifiers shared by every Group 7 contract.
 *         The frontend computes the same values with viem: keccak256(toBytes("SUPPLIER_ROLE")).
 */
library Roles {
    /// @dev Same value as OpenZeppelin AccessControl.DEFAULT_ADMIN_ROLE.
    bytes32 internal constant ADMIN = 0x00;
    bytes32 internal constant SUPPLIER = keccak256("SUPPLIER_ROLE");
    bytes32 internal constant DISTRIBUTION_CENTRE = keccak256("DISTRIBUTION_CENTRE_ROLE");
    bytes32 internal constant RESTAURANT = keccak256("RESTAURANT_ROLE");
    bytes32 internal constant QUALITY_OFFICER = keccak256("QUALITY_OFFICER_ROLE");
    bytes32 internal constant AUDITOR = keccak256("AUDITOR_ROLE");
    bytes32 internal constant TRANSPORTER = keccak256("TRANSPORTER_ROLE");
}
