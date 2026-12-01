# Group 7 – Hardhat (Members 1 and 4)

Smart contracts for the **Blockchain-Based Food Ingredient Supply Chain Traceability System**.
This folder covers Features F1–F5 and the shared role system. Member 1 owns the core batch and custody logic; Member 4 adds the evidence and withdrawal workflows.

| Contract | Purpose | Features |
|---|---|---|
| `Roles.sol` | Role ids shared by all contracts | – |
| `AccessRegistry.sol` | Registers organisations and their roles (OpenZeppelin AccessControl) | all |
| `AccessControlled.sol` | Base contract with `onlyRole(...)` that checks the shared registry (Member 4 inherits it) | all |
| `BatchRegistry.sol` | Product catalogue, batch registration, batch hold/withdraw status | F1 |
| `CustodyLedger.sol` | Transfers, transporter shipment status, receipts, disputes, corrections, usage, delivery exceptions, hash-chained history | F1, F2, F3 |
| `EvidenceRegistry.sol` | SHA-256 evidence commitments, quality readings, integrity checks and batch evidence lists | F4 |
| `WithdrawalManager.sol` | Atomic holds/withdrawals, recipient snapshot, restaurant acknowledgements and closure | F5 |

Agreed field names, IDs and statuses: see [`../SHARED_INTERFACE_SPEC.md`](../SHARED_INTERFACE_SPEC.md).

---

## 1. Setup

Requirements: **Node.js 22 LTS** (24 LTS also works; odd versions such as 23 or 25 show an "unsupported" warning), npm, MetaMask. Full setup: [`../SETUP.md`](../SETUP.md).

```powershell
cd implementation_group_7/hardhat
npm install
npm run compile
npm run test
```

## 2. Run the local blockchain and deploy

Terminal 1 – keep it open:

```powershell
npm run node
```

Terminal 2:

```powershell
npm run deploy     # deploys 5 contracts, registers 7 demo users + WithdrawalManager and 4 products
npm run seed       # optional: chicken batch CHK-2026-0001, carried by the transporter, 100 cases already at the DC
npm run export     # writes ABIs + addresses for the frontend
```

`npm run setup:local` runs all three. If Ignition asks to confirm the deployment to `localhost`, answer `y`.

### What `npm run export` produces

| File | For |
|---|---|
| `exports/abi/accessRegistry.json`, `batchRegistry.json`, `custodyLedger.json`, `evidenceRegistry.json`, `withdrawalManager.json` | Frontend (Members 3 and 4), copied to `../frontend/src/abi/` automatically if that folder exists |
| `exports/frontend.env` | Paste into the frontend `.env` (`NEXT_PUBLIC_ACCESS_REGISTRY_ADDRESS=…` etc.) |
| `exports/deployment.json` | Chain id, addresses, role ids and demo accounts (Members 2 and 4) |

ABI files have the same shape as in tutorial 3. The frontend uses **ethers.js v6**, as the approved proposal says (§5.2):

```ts
import { BrowserProvider, Contract } from "ethers";
import custodyLedger from "@/abi/custodyLedger.json";

const signer = await new BrowserProvider(window.ethereum).getSigner();
const ledger = new Contract(process.env.NEXT_PUBLIC_CUSTODY_LEDGER_ADDRESS!, custodyLedger.abi, signer);
const tx = await ledger.confirmReceipt(transferId);
await tx.wait();
```

To show a readable error (MetaMask "Reject", or a contract revert such as `NotReceiver`), use the `txErrorName` helper in [`../SHARED_INTERFACE_SPEC.md`](../SHARED_INTERFACE_SPEC.md) §7. Extend its ABI list for the Member 4 contracts when displaying their custom errors; a transaction can revert inside another contract (e.g. `BatchNotFound` from `BatchRegistry`).

## 3. MetaMask

1. Add network: RPC `http://127.0.0.1:8545`, chain id `31337`, symbol `ETH`.
2. Import accounts #0–#7 from the private keys printed by `npm run node` (roles are listed in the spec, §2).
3. **After restarting the node**, open MetaMask → Settings → Advanced → *Clear activity tab data* for each account. Otherwise you'll get nonce errors.

## 4. Demo walkthrough (matches the proposal)

If you ran `npm run seed` (or `setup:local`), steps 1–3 are already done. Start at step 4; the transfer ids below still match.

| Step | Account | Call | Shows |
|---|---|---|---|
| 1 | #1 Supplier | `registerBatch(1, "CHK-2026-0001", 100, …)` | Batch on chain |
| 2 | #1 Supplier | `createTransfer(batch, DC, 100, deadline, docHash, transporter #7)` | Signed handover (F3) |
| 2b | #7 Transporter | `updateShipmentStatus(1, PickedUp…Arrived, note)` | Shipment status (proposal §1.3) |
| 3 | #2 DC | `confirmReceipt(1)` | DC stock = 100 |
| 4 | #2 DC | `createTransfer(batch, RestaurantA, 40, …)` and `(…, RestaurantB, 50, …)` | Pass `0x0` as transporter if the DC delivers itself. DC keeps 10 for step 9 |
| 5 | #3 Restaurant A | `confirmReceipt(2)` | – |
| 6 | #4 Restaurant B | `disputeReceipt(3, 44, "6 cases missing")` | **F2**: disputed, not in stock |
| 7 | #2 DC | `recordCorrection(3, 44, "Short-loaded")` | Restaurant B stock = 44, 6 written off. The DC can only accept B's count (44); a different figure needs the quality officer |
| 8 | #5 Quality officer | `getBatchRecipients(batch)` → [A, B] | **F1** trace (also lists deliveries still in transit) |
| 9 | #2 DC | `createTransfer(batch, RestaurantA, 10, deadline = now + 2 min, …)` (transfer 4), then wait | `isOverdue(4)` = true → **F3** `flagException(4, Delayed, …)` |
| 10 | anyone | `verifyEvents(batch, editedCopy)` → `false, index` | Tamper detection |

## 5. Design notes (for the presentation)

- **Routes follow the proposal.** Supplier → distribution centre → restaurant only. A transporter reports shipment stages (AwaitingPickup → PickedUp → OnTheWay → Arrived, forward only), but custody changes only when the receiver signs.
- **Roles on chain.** Role-based actions (register, dispatch, usage, status changes, corrections by a quality officer) check the caller's role in `AccessRegistry`. Receipt, dispute and exception calls are limited to the transfer's named parties. Either way, calling the contract directly (bypassing the UI) is still rejected (proposal §5.2.1). Roles only change through `registerOrganisation`, `assignRole` and `revokeRole`; OpenZeppelin's `grantRole`/`renounceRole` are disabled, and the admin can't remove its own admin role.
- **Stock balance per holder.** Each holder has its own stock balance per batch. A dispatch can't exceed the sender's confirmed balance. Quantities in transit or under dispute are not usable.
- **Corrections are appended.** `quantitySent` and `quantityReported` are never overwritten. A `Correction` record is added with who settled it and why.
- **Hash chain.** Each custody event stores `prevHash` and `eventHash = keccak256(batchId, fields…, prevHash)`. The first event links to the batch's `registrationHash`. `verifyEvents` recomputes the hashes from an off-chain copy to find edited or deleted rows (Yaga et al., 2018). `utils/hashEvent.ts` does the same in TypeScript for the API.
- **Little data on chain.** Only IDs, quantities, statuses and SHA-256 digests are stored on chain. Documents and personal details stay in the database.
- **Batch hold.** A batch that is OnHold or Withdrawn can't be dispatched or used, but goods already on the road can still be received. A restaurant is added to `getBatchRecipients` when the batch is dispatched to it, so withdrawal notices also reach deliveries still on the road. OnHold can be released back to Active; Withdrawn is final.
- **Disputes.** The sender can only acknowledge the receiver's count. Accepting any other figure (e.g. after a CCTV recount) needs a quality officer.
- **Quality evidence (F4).** The original file is saved by Member 2's API in MySQL and its SHA-256 digest is committed by a contributor using `EvidenceRegistry`. Quality checks additionally record the reporter's asserted temperature (tenths of a Celsius degree) and pass/fail result. Neither a hash match nor a claimed pass independently validates the source or sensor reading.
- **Withdrawals (F5).** `WithdrawalManager` is registered as a `QUALITY_OFFICER`-role contract during deployment. A human quality officer signs `placeHold`, `releaseHold` or `issueWithdrawal`; the manager updates `BatchRegistry` and snapshots all restaurant recipients atomically, including shipments still in transit or disputed. Restaurants acknowledge their own notices; closure requires all acknowledgements and never reverses the Withdrawn status.

## 6. Member 4 contract integration

Both new contracts inherit `AccessControlled`, use the same `AccessRegistry` roles as Member 1, and are deployed by `ignition/modules/Deployment.ts`. Deployment registers the `WithdrawalManager` **contract address**, in addition to the seven demonstration wallets, as an organisation holding the `QUALITY_OFFICER` role. This is necessary because `BatchRegistry.updateBatchStatus` checks the *calling contract's* role when invoked by the manager. Do not replace the registration with `grantRole` (disabled).

`npm run setup:local` deploys/seeds/exports all five contracts. `npm run export` updates `exports/deployment.json`, `exports/frontend.env`, and the five frontend ABI snapshots. Keep those exports and the running Hardhat node in sync; reinstalling or resetting a local node may invalidate existing contract addresses and all database receipt references.

Member 4 browser walkthrough and the MySQL migration are described in [`../README.md`](../README.md#member-4-integration-f4-and-f5).

## 7. Tests

`npm run test` deploys with the real Ignition module (`test/fixture.ts`), so the deployment itself is tested too. It covers access control (including admin self-lockout and disabled `grantRole`/`renounceRole`), F1–F3 flows, evidence registration and quality check roles/digests (F4), and F5 holds, recipient snapshots, acknowledgements, closure and permanent withdrawal semantics.

Latest integration run: **61 passing** across core and Member 4 contract suites. `deploy`, `seed` and `export` were checked against a fresh `npx hardhat node`. Run `npm run test` and `npm run setup:local` on your own development machine before the team rehearsal.

## 8. Troubleshooting

| Problem | Fix |
|---|---|
| `Error: listen EADDRINUSE :8545` | `netstat -ano \| findstr :8545` then `taskkill /PID <id> /F` |
| `nonce too high` / tx stuck in MetaMask | Clear activity tab data (see §3) |
| Frontend shows old data after redeploy | Run `npm run export` again and restart `npm run dev`. On a fresh node the addresses are always the same; redeploying to a node that is still running gives new addresses, so run `seed` and `export` again |
| Node version warning | You're on an odd version (23, 25). `nvm use 22` |
| `HH501: Couldn't download compiler` | Network/Node 23+ issue. Retry on Node 22, or download `solc-windows-amd64-v0.8.24+commit.e11b9ed9.exe` from binaries.soliditylang.org into `%LOCALAPPDATA%\hardhat-nodejs\Cache\compilers-v2\windows-amd64\` |
