import { keccak256, toBytes, zeroHash } from "viem";

/** Role ids - identical to contracts/Roles.sol. */
export const ROLES = {
  ADMIN: zeroHash,
  SUPPLIER: keccak256(toBytes("SUPPLIER_ROLE")),
  DISTRIBUTION_CENTRE: keccak256(toBytes("DISTRIBUTION_CENTRE_ROLE")),
  RESTAURANT: keccak256(toBytes("RESTAURANT_ROLE")),
  QUALITY_OFFICER: keccak256(toBytes("QUALITY_OFFICER_ROLE")),
  AUDITOR: keccak256(toBytes("AUDITOR_ROLE")),
  TRANSPORTER: keccak256(toBytes("TRANSPORTER_ROLE")),
} as const;

/** Demo organisations registered at deploy time. accountIndex = Hardhat node account number. */
export const DEMO_ORGS = [
  { key: "Supplier", accountIndex: 1, name: "Demo Poultry Supplier", location: "Johor", role: ROLES.SUPPLIER },
  { key: "DistributionCentre", accountIndex: 2, name: "Demo Distribution Centre", location: "Shah Alam", role: ROLES.DISTRIBUTION_CENTRE },
  { key: "RestaurantA", accountIndex: 3, name: "Restaurant A", location: "Bukit Jalil", role: ROLES.RESTAURANT },
  { key: "RestaurantB", accountIndex: 4, name: "Restaurant B", location: "Puchong", role: ROLES.RESTAURANT },
  { key: "QualityOfficer", accountIndex: 5, name: "Quality Officer", location: "Head office", role: ROLES.QUALITY_OFFICER },
  { key: "Auditor", accountIndex: 6, name: "Auditor", location: "Head office", role: ROLES.AUDITOR },
  { key: "Transporter", accountIndex: 7, name: "Demo Cold-Chain Logistics", location: "Klang Valley", role: ROLES.TRANSPORTER },
] as const;

/** Product catalogue registered at deploy time. Product ids follow this order (1-4). */
export const PRODUCTS = [
  { name: "Chicken fillet", unit: "case" },
  { name: "Beef patty", unit: "case" },
  { name: "Lettuce", unit: "kg" },
  { name: "Cheese slice", unit: "case" },
] as const;

/** Enum values as numbers - same order as the Solidity enums. */
export const BatchStatus = { Active: 0, OnHold: 1, Withdrawn: 2 } as const;
export const TransferStatus = { InTransit: 0, Received: 1, Disputed: 2, Resolved: 3 } as const;
export const ExceptionType = { Delayed: 0, Missing: 1, Damaged: 2, TemperatureBreach: 3, Other: 4 } as const;
export const ShipmentStage = { AwaitingPickup: 0, PickedUp: 1, OnTheWay: 2, Arrived: 3 } as const;
export const EventType = {
  Dispatched: 0,
  Received: 1,
  Disputed: 2,
  Corrected: 3,
  Used: 4,
  ExceptionFlagged: 5,
  ShipmentUpdated: 6,
} as const;

export const CORE_CONTRACTS = ["AccessRegistry", "BatchRegistry", "CustodyLedger"] as const;
/** Member 4's contracts - exported automatically once they exist in contracts/. */
export const MEMBER4_CONTRACTS = ["EvidenceRegistry", "WithdrawalManager"] as const;
