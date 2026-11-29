# BCD Traceability

Blockchain assignment for tracing a frozen chicken batch from a supplier through a distribution centre to a restaurant.

## Local MySQL setup

1. Connect to a local MySQL 8.4 server with an account that can create a database and its tables.
2. Open `bcd_mysql_starter.sql` in MySQL Workbench and execute the whole script. From the command line, open the MySQL client with `mysql -u YOUR_LOCAL_USER -p` and run `SOURCE bcd_mysql_starter.sql` from the repository directory.
3. On a fresh database, the final query should return `SHP-001` and `SHP-002` with status `PLANNED` and `batch_registered = 0`. You can rerun the script without resetting the seeded records.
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
npm.cmd --prefix backend run read-draft -- CHK-2026-0002
```

For the manually created draft, expect `submissionStatus: "pending"` and `onChainBatchId: null`. The query returns product ID and quantity as decimal strings to preserve their MySQL integer precision. The shared Next.js app can call `readBatchDraft` with its server-side MySQL connection pool.

## Create a draft and hash it

After applying the second SQL migration, run `npm.cmd --prefix backend run create-draft -- CHK-2026-0003` from the repository directory. This command creates a sample draft for 100 cases of chicken using the product ID from Member 1's seed. Use a fresh lot code if you repeat it.

The command returns `submissionStatus: "pending"`, a null on-chain ID, and a `dataHash` in the contract's `0x`-prefixed format. The digest covers the exact saved UTF-8 record bytes. The existing manual draft can still be read and keeps its empty digest.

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

## Next.js handoff

Use these modules from server-side routes in the team's Next.js app. Keep database credentials server-side. The CLI's unlocked-account signing is for the local demo. In the app, the wallet submits the transaction, then the route passes its hash to the relevant verification function.

| Route purpose | Backend function |
| --- | --- |
| Read or create a batch draft | `readBatchDraft` or `createBatchDraft` |
| Verify batch registration | `confirmBatchRegistration` |
| List batch transfers and restaurant destinations | `readBatchTransfers` and `readBatchTrace` |
| Verify dispatch, delivery, dispute or correction | `confirmTransfer`, `confirmDelivery` or `confirmCorrection` |
| Store and verify evidence | `storeBatchEvidence` and `verifyBatchEvidence` |

## Store and check batch evidence

Run `npm.cmd --prefix backend run store-evidence -- CHK-2026-0003 "C:\path\to\sample.txt"`. The prototype saves the original bytes in MySQL off-chain, linked to the confirmed batch ID, and returns a SHA-256 `dataHash` that Member 4 can register on chain. It supports files under 16 MiB. Storing identical bytes for the same batch reuses the existing record.

Run `npm.cmd --prefix backend run verify-evidence -- CHK-2026-0003 "C:\path\to\sample.txt" 0xDIGEST`, using the returned digest. Expect `matches: true` for the original and `matches: false` for a changed copy. This command compares file bytes with the saved digest. The on-chain evidence registration is a separate step through Member 4's contract.

## Shared demo data

Batch `CH-001` is 100 kg of frozen chicken from Demo Poultry Supplier. Use whole grams in MySQL, API payloads, and contract integration. The UI can display kilograms.

| Shipment | From | To | Planned quantity |
| --- | --- | --- | ---: |
| `SHP-001` | Demo Poultry Supplier (`SUP-001`) | Demo Distribution Centre (`DC-001`) | 100,000 g |
| `SHP-002` | Demo Distribution Centre (`DC-001`) | Demo Restaurant (`RES-001`) | 40,000 g |

The backend moves shipments from `PLANNED` to `DISPATCHED`. A matching receipt becomes `RECEIVED`. A mismatch becomes `DISPUTED` and retains both quantities. For a discrepancy demo, dispatch 40,000 g and record 38,000 g received on `SHP-002`. Show an overdue indicator when a `DISPATCHED` shipment has an expected arrival time earlier than the current UTC time.

## Database queries for the dashboard

```sql
SELECT * FROM shipment_reconciliation WHERE batch_id = 'CH-001' ORDER BY shipment_id;
SELECT * FROM restaurant_batch_receipts WHERE batch_id = 'CH-001' ORDER BY shipment_id, log_index;
```

- `shipment_reconciliation` returns planned, dispatched and received quantities in grams. Its variance is received minus dispatched, so a 38 kg receipt against a 40 kg dispatch shows `-2000`. A disputed receipt has no accepted stock quantity. `is_overdue` indicates a dispatched shipment past its expected arrival without a recorded receipt. An unset arrival time yields `0`.
- `restaurant_batch_receipts` traces the batch to each restaurant with a matching receipt event stored by the backend. It returns the supplier, restaurant, shipment and transaction reference. It includes disputed receipts so quality staff can still investigate the destination. Expect no rows on a fresh seed until the backend records a receipt.

## Hardhat integration

Confirm the event names and ID encoding with Member 1 before integration. The proposed events are `BatchRegistered`, `ShipmentDispatched`, and `ShipmentReceiptRecorded`. Each event identifies the batch. Dispatch and receipt also identify the shipment and carry the relevant quantity. If Solidity uses `bytes32` IDs, agree on the encoding and share it with the API and frontend developers.

The backend should verify the successful receipt, emitting contract, IDs, and quantities before recording an event and applying the corresponding shipment update in one database transaction. Store the transaction hash as its 32 decoded bytes. The `chain_id`, `tx_hash`, and `log_index` primary key identifies an event when a receipt is processed again. The starter seeds planned shipments. Register the batch on Hardhat during the demo.

The first integration milestone is reading `CH-001` on the Next.js dashboard after a wallet-signed batch registration on the local Hardhat node. Then dispatch the two shipments and record restaurant receipt. Use the discrepancy scenario to demonstrate the difference between a receipt reported on chain and stock accepted by the restaurant.

The proposal also covers evidence verification and withdrawal acknowledgement. The evidence workflow needs off-chain storage for files and readings, with SHA-256 digests recorded through `EvidenceRegistry`. The withdrawal workflow needs a quality-officer action and acknowledgements from affected restaurants through `WithdrawalManager`. These workflows depend on the corresponding contracts and dashboard routes.
