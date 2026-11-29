# BCD Traceability

Blockchain assignment for tracing a chicken batch from a supplier through a distribution centre to restaurants. The team uses MySQL 8.4 for off-chain data and Member 1's Hardhat contracts for batch registration and custody events.

## Local MySQL setup

1. Connect to a local MySQL 8.4 server with an account that can create a database and its tables.
2. Open `bcd_mysql_starter.sql` in MySQL Workbench and execute the whole script. From the command line, open the MySQL client with `mysql -u YOUR_LOCAL_USER -p` and run `SOURCE bcd_mysql_starter.sql` from the repository directory.
3. The starter's final query checks the original SQL-only fixture, `CH-001`. The integrated demo uses the tables created by the migrations below and the Hardhat lot `CHK-2026-0003`.
4. Run `sql/001_create_batch_drafts.sql` after the starter to create the batch draft table. In the MySQL client, run `SOURCE sql/001_create_batch_drafts.sql` from the repository directory.
5. Run `SOURCE sql/002_add_batch_draft_hash.sql` once per database to add storage for the exact batch record bytes and SHA-256 digest. Existing draft rows are preserved.
6. Run `SOURCE sql/003_add_batch_registration_receipt.sql` once per database before trying Hardhat registration. It adds fields for the confirmed receipt and supplier wallet.
7. Run `SOURCE sql/004_create_batch_transfers.sql` to store verified dispatches by their contract-assigned transfer IDs.
8. Run `SOURCE sql/005_add_transfer_receipts.sql` once per database before receiving a transfer.
9. Run `SOURCE sql/006_create_batch_evidence.sql` before storing evidence files.
10. Run `SOURCE sql/007_add_transfer_corrections.sql` once per database before listing or resolving transfers. It adds separate correction fields while preserving the original dispatch and disputed receipt.

## Read a draft from Node.js

Run these PowerShell commands from the repository directory after creating a local draft. Enter the MySQL password when prompted. Set `BCD_DB_USER` before running the check if you use a MySQL account other than `root`.

```powershell
npm.cmd --prefix backend ci
npm.cmd --prefix backend run read-draft -- CHK-2026-0003
```

For a newly created draft, expect `submissionStatus: "pending"` and `onChainBatchId: null`. The query returns product ID and quantity as decimal strings to preserve their MySQL integer precision. The shared Next.js app can call `readBatchDraft` with its server-side MySQL connection pool.

## Create a draft and hash it

Apply the SQL migrations and start the seeded Hardhat node before creating a draft. From the repository directory, run `npm.cmd --prefix backend run create-draft -- CHK-2026-0003 "C:\path\to\hardhat\exports"`. This creates a sample draft for 100 cases of chicken. The backend reads the unit for product `1` from `BatchRegistry.getProduct` before hashing the draft. Use a fresh lot code if you repeat it.

The command returns `submissionStatus: "pending"`, a null on-chain ID, and a `dataHash` in the contract's `0x`-prefixed format. The digest covers the exact saved UTF-8 record bytes. Registration checks the product unit again when verifying the receipt.

## Register and verify a draft on Hardhat

In Member 1's `hardhat/` directory, start the node with `npm.cmd run node`. Keep it running and execute `npm.cmd run setup:local` in another terminal for the fresh node. That deploys the contracts, loads the demo roles and product, and generates deployment exports. The seed uses `CHK-2026-0001`; create a different lot through the backend.

From the backend repo directory, run `npm.cmd --prefix backend run register-draft -- CHK-2026-0003 "C:\path\to\hardhat\exports"`. This demo command uses the local Hardhat supplier to sign the transaction and checks the resulting receipt before updating the pending row. Expect the returned status to be `confirmed` with a batch ID and transaction hash.

To verify an already-submitted transaction, use `npm.cmd --prefix backend run confirm-draft -- CHK-2026-0003 "C:\path\to\hardhat\exports" 0xTRANSACTION_HASH`. A matching retry returns the same saved result. Restarting a local Hardhat node clears its chain history, so use a fresh demo database for a new chain when you need to register the same lots again.

## Dispatch a confirmed batch to the distribution centre

Keep the Hardhat node that registered the batch running. From the backend repo directory run `npm.cmd --prefix backend run dispatch-draft -- CHK-2026-0003 "C:\path\to\hardhat\exports"`. The demo sends the draft's full quantity from its supplier to the distribution centre, with an arrival deadline 24 hours after Hardhat's pending block time.

The command checks the successful `TransferCreated` receipt and saves the batch ID, transfer ID, sender and receiver wallets, quantity, deadline and transaction reference in `batch_transfers`. Expect `custodyStatus: "InTransit"`. To verify an already-submitted dispatch again, run `npm.cmd --prefix backend run confirm-transfer -- CHK-2026-0003 "C:\path\to\hardhat\exports" 0xDISPATCH_TX_HASH`. Reusing the same receipt keeps one MySQL row.

## Receive a transfer

Run `npm.cmd --prefix backend run receive-transfer -- CHK-2026-0003 "C:\path\to\hardhat\exports" TRANSFER_ID`, substituting the ID printed by dispatch. The command uses the saved destination wallet to sign the local delivery. It verifies the `ReceiptConfirmed` event and saves the reported and accepted quantities, receipt transaction reference, and `Received` status.

To verify an existing delivery transaction again, run `npm.cmd --prefix backend run confirm-delivery -- CHK-2026-0003 "C:\path\to\hardhat\exports" TRANSFER_ID 0xDELIVERY_TX_HASH`. A matching retry returns the saved receipt without adding another transfer.

Once the distribution centre has received the stock, dispatch 60 of the 100 cases to Restaurant A with `npm.cmd --prefix backend run dispatch-restaurant -- CHK-2026-0003 "C:\path\to\hardhat\exports" A 60`. Receive that delivery with `receive-transfer` using the new transfer ID. The remaining 40 cases at the distribution centre are available for the Restaurant B demo.

## Report a receipt discrepancy

Dispatch 40 cases to Restaurant B with `npm.cmd --prefix backend run dispatch-restaurant -- CHK-2026-0003 "C:\path\to\hardhat\exports" B 40`. Use the resulting transfer ID in `npm.cmd --prefix backend run dispute-transfer -- CHK-2026-0003 "C:\path\to\hardhat\exports" TRANSFER_ID 38`.

The backend verifies the receiver's `ReceiptDisputed` event and saves its transaction reference. Expect 40 sent, 38 reported, a null accepted quantity, and `Disputed` status. Restaurant B has zero credited stock for this transfer until a correction is recorded on chain. Use `confirm-delivery` with the dispute transaction hash if you need to verify the same event again.

## Trace a batch to its restaurant destinations

Run `npm.cmd --prefix backend run trace-batch -- CHK-2026-0003 "C:\path\to\hardhat\exports"`. The trace uses Hardhat's `getBatchRecipients` for the restaurant list, so a restaurant appears as soon as a dispatch reaches the chain. It then attaches MySQL transfer records and receipt references for each address. An empty transfer list means the destination is on chain and its dispatch is still waiting to be verified into MySQL.

## List transfers and check overdue deliveries

Run `npm.cmd --prefix backend run list-transfers -- CHK-2026-0003 "C:\path\to\hardhat\exports"` for all saved transfers, including the supplier-to-distribution-centre leg. Each in-transit row uses Hardhat's `isOverdue` check. An overdue transfer stays in transit until a receipt is recorded.

For a delayed-delivery demo, create and register a fresh lot, then pass `30` as the last argument to `dispatch-draft` to set a 30-second deadline. Keep the transfer open, wait past the deadline and mine a block on the local node with `evm_mine`. Run `list-transfers` again and check `isOverdue: true`.

## Resolve a disputed receipt

Run `npm.cmd --prefix backend run resolve-transfer -- CHK-2026-0003 "C:\path\to\hardhat\exports" TRANSFER_ID` for Restaurant B's disputed transfer. This local demo uses the sender to accept the receiver's reported quantity. Expect `Resolved`, 38 accepted and 2 written off. The dispatch, disputed receipt and correction remain separately identifiable by their transaction hashes. To retry verification without resubmitting, run `confirm-correction` with the same lot, exports path, transfer ID and the existing correction transaction hash.

## Member 2 handoff

Use these modules from server-side routes in the team's Next.js app. Keep database credentials server-side. The CLI's unlocked-account signing is for the local demo. In the app, the wallet submits the transaction, then the route passes its hash to the relevant verification function.

| Route purpose | Backend function |
| --- | --- |
| Read or create a batch draft | `readBatchDraft(database, lotCode)` or `createBatchDraft(database, registry, input)` |
| Verify batch registration | `confirmBatchRegistration` |
| List batch transfers and restaurant destinations | `readBatchTransfers` and `readBatchTrace` |
| Verify dispatch, delivery, dispute or correction | `confirmTransfer`, `confirmDelivery` or `confirmCorrection` |
| Store and verify evidence | `storeBatchEvidence` and `verifyBatchEvidence` |

The integrated custody states are `InTransit`, `Received`, `Disputed` and `Resolved`. The backend verifies `BatchRegistered`, `TransferCreated`, `ReceiptConfirmed`, `ReceiptDisputed` and `CorrectionRecorded` using the exported ABIs. Contract IDs are decimal strings at the API boundary, and deadlines and dates are Unix seconds.

### What each member needs

- **Member 1:** Share the fresh `hardhat/exports/` from the demo node. The backend reads `deployment.json`, `abi/batchRegistry.json`, and `abi/custodyLedger.json`. Share changes to function signatures, event fields or demo roles with Members 2 and 3.
- **Member 3:** Start with batch details and restaurant tracing in server-side Next.js routes. Create drafts through the backend, use the returned `dataHash` in the MetaMask call, and send the transaction hash to the server verifier. Keep numeric IDs and whole quantities as decimal strings at the API boundary.
- **Member 4:** Use `storeBatchEvidence` and pass the returned `dataHash` and current on-chain `batchId` to the evidence contract. Keep the original file in MySQL. Use `readBatchTrace` to find withdrawal targets, including destinations with a dispatch still in transit.

### Prompt to paste into your agent

```text
I'm Member [1, 3 or 4] in Group 7. We're combining Member 2's backend
(PR #1, codex/mysql-starter) with Member 1's Hardhat contracts
(PR #2, member1/hardhat-contracts) in MilneB21/bcd-ass.

Read README.md, backend/, sql/, SHARED_INTERFACE_SPEC.md and the current
hardhat/exports/. Check which branches are already merged. Use MySQL 8.4
and the same Hardhat RPC, deployment addresses and ABIs as the wallet.
Use CHK-2026-0003 as the shared demo lot and look up its batch ID on the
current deployment. Product 1 is chicken fillet in cases.

Work on my member's part only.
- Member 1: verify that fresh exports include BatchRegistry and CustodyLedger
  and their event signatures match the backend.
- Member 3: use Member 2's backend functions in server-side Next.js routes.
  Start with the batch and restaurant trace reads. For updates, have MetaMask
  send the transaction and pass its hash to the server verifier.
  Keep MySQL credentials on the server.
- Member 4: use storeBatchEvidence to get the digest and current batch ID.
  Register the digest in the evidence contract. Use readBatchTrace to
  find withdrawal targets, including in-transit deliveries.

Run the checks for my part. Report what passed, what is pending, and which
branch or files the team should use.
```

## Store and check batch evidence

Run `npm.cmd --prefix backend run store-evidence -- CHK-2026-0003 "C:\path\to\sample.txt"`. The prototype saves the original bytes in MySQL off-chain, linked to the confirmed batch ID, and returns a SHA-256 `dataHash` that Member 4 can register on chain. It supports files under 16 MiB. Storing identical bytes for the same batch reuses the existing record.

Run `npm.cmd --prefix backend run verify-evidence -- CHK-2026-0003 "C:\path\to\sample.txt" 0xDIGEST`, using the returned digest. Expect `matches: true` for the original and `matches: false` for a changed copy. This command compares file bytes with the saved digest. The on-chain evidence registration is a separate step through Member 4's contract.
