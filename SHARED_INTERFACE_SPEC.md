# Group 7 – Shared Interface Spec

> **Status:** Member 1 validates the core contracts in `hardhat/contracts/` with the Hardhat test suite. Member 2's backend uses MySQL 8.4. The shared Next.js integration is a separate milestone.
> If the group changes something, Member 1 updates the contracts and this file together.

Project: Blockchain-Based Food Ingredient Supply Chain Traceability System (McDonald's case study, academic prototype).

---

## 1. Who owns what

| Member | Owns | Depends on this spec for |
|---|---|---|
| 1 – Solidity/Hardhat | `AccessRegistry`, `BatchRegistry`, `CustodyLedger`, shared deployment | – |
| 2 – Database/API | Local DB, Next.js API routes, SHA-256 hashing, tx references | IDs, statuses, hashes, on-chain/off-chain split (§3–§6) |
| 3 – Frontend/wallet | MetaMask, role-based pages, batch/dispatch/receipt forms | Roles, accounts, contract functions, errors (§2, §7) |
| 4 – Evidence/withdrawals | `EvidenceRegistry`, `WithdrawalManager`, testing, final docs | Roles, `AccessControlled` base, batch status, recipient query (§8) |

**Database:** MySQL 8.4. The backend setup and integration guide are in [Member 2's README](https://github.com/MilneB21/bcd-ass/blob/codex/mysql-starter/README.md#member-2-handoff).

---

## 2. Roles and demo accounts

Roles live in `AccessRegistry` (OpenZeppelin AccessControl). Role id = `keccak256("<NAME>_ROLE")`, except the admin, which is `0x00…00`.

| Hardhat account | Role | Demo organisation |
|---|---|---|
| #0 `0xf39F…2266` | ADMIN | Administrator (Head office) |
| #1 `0x7099…79C8` | SUPPLIER | Demo Poultry Supplier (Johor) |
| #2 `0x3C44…93BC` | DISTRIBUTION_CENTRE | Demo Distribution Centre (Shah Alam) |
| #3 `0x90F7…b906` | RESTAURANT | Restaurant A (Bukit Jalil) |
| #4 `0x15d3…6A65` | RESTAURANT | Restaurant B (Puchong) |
| #5 `0x9965…A4dc` | QUALITY_OFFICER | Quality Officer (Head office) |
| #6 `0x976E…0aa9` | AUDITOR | Auditor (Head office) |
| #7 `0x14dC…9955` | TRANSPORTER | Demo Cold-Chain Logistics (Klang Valley) |

The full addresses are written to `hardhat/exports/deployment.json` by `npm run export`. Private keys are printed by `npx hardhat node`. They are public test keys, so **never** use them on a real network.

---

## 3. Identifiers

| ID | Type | Created by | Notes |
|---|---|---|---|
| `productId` | uint256, starts at 1 | Admin, on chain | 1 Chicken fillet (case), 2 Beef patty (case), 3 Lettuce (kg), 4 Cheese slice (case) |
| `batchId` | uint256, starts at 1 | `BatchRegistry.registerBatch` | **Primary key shared by chain and DB.** Read it from the `BatchRegistered` event in the tx receipt |
| `lotCode` | string, unique | Supplier types it | Format `<PRODUCT>-<YYYY>-<NNNN>`, e.g. `CHK-2026-0001`. Can look up `batchId` with `getBatchIdByLotCode` |
| `transferId` | uint256, starts at 1 | `CustodyLedger.createTransfer` | One per shipment leg. Read it from the `TransferCreated` event |
| wallet address | 0x… checksummed | – | Organisation identity. The DB stores it as text |

## 4. Units, numbers and time

- **Quantities are whole numbers** (`uint256`) in the product's unit (`case` or `kg`). The backend reads the unit with `BatchRegistry.getProduct(productId)` before hashing a draft and checks it when confirming registration. The API uses decimal strings for IDs and quantities.
- **Times are Unix seconds** (`uint64`). The UI converts them to local dates.
- `expectedBy` is the agreed delivery deadline. The demo suggests now + 2 minutes for the "delayed" scenario and now + 1 day otherwise.

## 5. Statuses (enum numbers as returned by viem)

| Enum | Values |
|---|---|
| `BatchStatus` | 0 Active · 1 OnHold · 2 Withdrawn |
| `TransferStatus` | 0 InTransit · 1 Received · 2 Disputed · 3 Resolved |
| `ExceptionType` | 0 Delayed · 1 Missing · 2 Damaged · 3 TemperatureBreach · 4 Other |
| `ShipmentStage` (set by the transporter, forward only) | 0 AwaitingPickup · 1 PickedUp · 2 OnTheWay · 3 Arrived |
| `EventType` (custody history) | 0 Dispatched · 1 Received · 2 Disputed · 3 Corrected · 4 Used · 5 ExceptionFlagged · 6 ShipmentUpdated |

"**Delayed**" in the UI = `isOverdue(transferId)` returns true (still in transit after `expectedBy`). The chain doesn't store this; it is computed when read.

`ShipmentStage` is the transporter's report of physical progress. Custody (`TransferStatus`) only changes when the receiver signs the receipt, so "Arrived" does not credit any stock.

## 6. What goes on chain vs in the database

| On chain (Member 1/4 contracts) | Database (Member 2) |
|---|---|
| IDs, wallet addresses, roles | Organisation contact details, staff users |
| Quantities, dates, statuses | Full batch record (supplier invoice no., farm, temperature log, etc.) |
| `dataHash` / `docHash`: **SHA-256** of the DB record or file | The record / uploaded file itself |
| Dispute & correction reasons (short text) | Photos, long notes |
| Custody event hash chain (keccak256) | Copy of each event + `txHash`, `blockNumber` |

**Hash format:** `0x` + 64 hex chars (bytes32). The API computes SHA-256 over the stored record/file and passes it to the frontend, and the frontend passes it to the contract.

**Write flow (so failed or rejected transactions never appear as confirmed):**
1. Frontend → API: save the record with `status = 'pending'` and get its SHA-256 `dataHash` back.
2. Frontend → MetaMask: send the contract call with that hash.
3. Wait for the receipt. Send its hash to the backend, which checks the chain, successful receipt, contract event, and draft fields before saving the confirmed ID and transaction reference.
4. A rejected wallet request or reverted transaction leaves the draft unconfirmed. The UI only shows verified records as confirmed.

### Member 2 backend tables

- `batch_drafts` holds lot codes, draft bytes and hashes, units, contract-assigned batch IDs, and verified registration references.
- `batch_transfers` holds contract-assigned transfer IDs, wallet addresses, quantities, deadlines, and separate dispatch, receipt, and correction references.
- `batch_evidence` holds the original file bytes and SHA-256 digest, linked to a confirmed batch ID. Member 4 registers the digest in the evidence contract.
- The chain retains the full custody event history. The backend verifies the dispatch, receipt, dispute, and correction events described in the handoff.

---

## 7. Contract functions (Member 1)

| Contract.function | Who can call | Feature |
|---|---|---|
| `AccessRegistry.registerOrganisation(account, name, location, role)` | Admin | all |
| `AccessRegistry.assignRole(account, newRole)` / `revokeRole(role, account)` | Admin. `assignRole(account, currentRole)` re-activates a revoked organisation. The admin can't remove its own admin role | all |
| `AccessRegistry.grantRole` / `renounceRole` | **Disabled** (revert `UseRegistryFunctions`), so roles only change through the functions above | – |
| `AccessRegistry.hasRole(role, account)` / `getOrganisation(account)` / `isActive(account)` | anyone (view). `isActive` = still holds its main role | role-based navigation |
| `BatchRegistry.registerProduct(name, unit)` | Admin | – |
| `BatchRegistry.registerBatch(productId, lotCode, quantity, productionDate, expiryDate, dataHash)` | Supplier. `dataHash` must not be `0x00…00`; `productionDate` must be > 0 and not in the future | F1 |
| `BatchRegistry.updateBatchStatus(batchId, status, reason)` | Quality officer. OnHold ↔ Active is reversible; **Withdrawn is final** | F5 hook |
| `BatchRegistry.getBatch(batchId)` / `getBatchIdByLotCode(lotCode)` | view | F1 |
| `CustodyLedger.createTransfer(batchId, to, quantity, expectedBy, docHash, transporter)` | Supplier→DC, DC→Restaurant. `transporter` = a TRANSPORTER wallet, or `0x0` if the sender delivers itself | F3 |
| `CustodyLedger.updateShipmentStatus(transferId, stage, note)` | The transfer's assigned transporter | F3 |
| `CustodyLedger.confirmReceipt(transferId)` | Receiver only | F2/F3 |
| `CustodyLedger.disputeReceipt(transferId, quantityReported, reason)` | Receiver only | F2 |
| `CustodyLedger.recordCorrection(transferId, acceptedQuantity, reason)` | Sender (only `acceptedQuantity == quantityReported`) or quality officer (any figure up to `quantitySent`) | F2 |
| `CustodyLedger.recordUsage(batchId, quantity, note)` | Restaurant | F2 |
| `CustodyLedger.flagException(transferId, type, reason)` | Sender, receiver, assigned transporter or quality officer | F3 |
| `CustodyLedger.getBatchRecipients(batchId)` | view. Every restaurant the batch was dispatched to (in transit, received or disputed) | **F1 trace**, F5 |
| `CustodyLedger.getTransfer`, `getBatchTransfers`, `getIncomingTransfers`, `getOutgoingTransfers`, `getTransporterTransfers`, `balanceOf`, `isOverdue`, `getExceptions`, `getCorrection` | view | dashboards |
| `CustodyLedger.getCustodyEvents(batchId)`, `verifyEvents(batchId, copy)` | view. `verifyEvents` returns `(false, 0)` for a batch that doesn't exist | tamper check |

**Custom errors the UI should translate** (from the compiled ABIs):

| Contract | Errors |
|---|---|
| `AccessRegistry` | `AccessControlUnauthorizedAccount(account, role)` (not admin), `AlreadyRegistered`, `NotRegistered`, `EmptyName`, `ZeroAddress`, `InvalidRole`, `CannotRemoveOwnAdmin`, `UseRegistryFunctions` |
| `BatchRegistry` | `Unauthorized(account, role)`, `ProductNotFound`, `BatchNotFound`, `DuplicateLotCode`, `EmptyField` (empty name/unit/lot code/reason or `dataHash`), `InvalidQuantity`, `InvalidDates`, `StatusUnchanged`, `AlreadyWithdrawn` |
| `CustodyLedger` | `Unauthorized(account, role)`, `TransferNotFound`, `BatchNotActive`, `NotDispatcher`, `InvalidRoute`, `InvalidQuantity` (also: the sender tried to accept a figure other than the receiver's count), `InsufficientBalance(available, requested)`, `InvalidDeadline`, `NotReceiver`, `NotSenderOrQualityOfficer`, `NotTransferParty`, `WrongStatus`, `NotOverdue`, `EmptyReason`, `InvalidTransporter`, `NotTransporter`, `InvalidStage` |

A `CustodyLedger` call can also revert inside `BatchRegistry` (e.g. `BatchNotFound` during `createTransfer`), so decode with **all three ABIs**. The frontend uses **ethers.js v6** (proposal §5.2). Suggested helper (a sketch; check it once the frontend exists):
```ts
import { Interface, isError } from "ethers";
import accessRegistry from "@/abi/accessRegistry.json";
import batchRegistry from "@/abi/batchRegistry.json";
import custodyLedger from "@/abi/custodyLedger.json";

// one Interface with every custom error (same-named errors have the same signature, so keep one copy)
const seen = new Set<string>();
const errors = new Interface(
  [...accessRegistry.abi, ...batchRegistry.abi, ...custodyLedger.abi].filter(
    (f: any) => f.type === "error" && !seen.has(f.name) && seen.add(f.name)
  )
);

export function txErrorName(err: any): string {
  if (isError(err, "ACTION_REJECTED")) return "Cancelled"; // user pressed Reject in MetaMask
  const data = err?.data ?? err?.info?.error?.data;
  const parsed = typeof data === "string" ? errors.parseError(data) : null;
  return parsed?.name ?? err?.shortMessage ?? "Transaction failed"; // e.g. "NotReceiver"
}

try {
  const tx = await ledger.recordUsage(batchId, qty, note);
  await tx.wait();
} catch (err) {
  showError(txErrorName(err));
}
```

## 8. Hooks for Member 4

- Inherit `contracts/AccessControlled.sol` and use `onlyRole(Roles.QUALITY_OFFICER)`, so all contracts share the same roles.
- **Withdrawal targets (F5):** `CustodyLedger.getBatchRecipients(batchId)` returns every restaurant the batch was dispatched to: deliveries still in transit, received and disputed. A restaurant is listed from the moment of dispatch, so a notice issued while goods are on the road still reaches it.
- **Hold/withdraw a batch:** `BatchRegistry.updateBatchStatus`. While a batch is not Active, `CustodyLedger` blocks further dispatch and usage, but goods already in transit can still be received. OnHold can be released back to Active; **Withdrawn is final** (`AlreadyWithdrawn`).
- **Simplest F5 split:** `WithdrawalManager` records notices and acknowledgements; the quality officer's screen calls `updateBatchStatus` directly. If `WithdrawalManager` should change the status itself, the admin registers its contract address with `registerOrganisation(wmAddress, "WithdrawalManager", "contract", QUALITY_OFFICER_ROLE)`. `grantRole` is disabled.
- **Evidence (F4):** link documents to `batchId` and store their SHA-256. `BatchRegistry.getBatch(batchId).dataHash` is the batch record's own digest.
- Add the new contracts to `hardhat/ignition/modules/Deployment.ts` (there's a marked spot). `npm run export` picks up `EvidenceRegistry`/`WithdrawalManager` ABIs automatically.

## 9. Decisions (based on the proposal)

- [x] **Database: MySQL 8.4.** Run the scripts on Member 2's branch in README order. See `SETUP.md` §2.5.
- [x] **Lot code format `CHK-2026-0001`.** The proposal only requires a unique batch ID.
- [x] **Routes: supplier → DC → restaurant only**, as in the proposal. DC-to-DC transfers removed. Restaurant-to-restaurant borrowing (Evidence E4) stays a future extension.
- [x] **Disputes: the sender acknowledges the receiver's count, or a quality officer settles on another figure; the shortfall is written off.** The sender can't overrule the receiver's count. The proposal only says the quantity is excluded "until a correction is recorded".
- [x] **Delayed-delivery demo deadline: 2 minutes.** The proposal says "the agreed window".
- [x] **Frontend library: ethers.js v6**, as the approved proposal says (§5.2). Reown AppKit can still provide the Connect button through its ethers adapter (`@reown/appkit-adapter-ethers`). Hardhat tests and scripts stay on viem; the proposal doesn't cover test tooling.
- [x] **Transporter role added**, following proposal §1.3 ("transporters will update shipment statuses"). The approved §5.2.1/§5.2.2 lists don't name it; this is an addition that doesn't contradict them, so mention it in the final documentation.
