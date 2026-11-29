import { encodeAbiParameters, keccak256, type Address, type Hex } from "viem";

/**
 * Off-chain version of CustodyLedger.hashEvent().
 * Member 2 can use this to re-check custody event rows stored in the database:
 * recompute each row's hash and compare it with the eventHash saved on chain.
 */
export type CustodyEventFields = {
  eventType: number;
  refId: bigint;
  actor: Address;
  counterparty: Address;
  quantity: bigint;
  timestamp: bigint;
  dataHash: Hex;
  prevHash: Hex;
};

export function hashCustodyEvent(batchId: bigint, e: CustodyEventFields): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: "uint256" },
        { type: "uint8" },
        { type: "uint256" },
        { type: "address" },
        { type: "address" },
        { type: "uint256" },
        { type: "uint64" },
        { type: "bytes32" },
        { type: "bytes32" },
      ],
      [batchId, e.eventType, e.refId, e.actor, e.counterparty, e.quantity, e.timestamp, e.dataHash, e.prevHash]
    )
  );
}
