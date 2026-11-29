# BCD Traceability

Blockchain assignment for tracing a frozen chicken batch from a supplier through a distribution centre to a restaurant.

## Local MySQL setup

1. Connect to a local MySQL 8.4 server with an account that can create a database and its tables.
2. Open `bcd_mysql_starter.sql` in MySQL Workbench and execute the whole script. From the command line, open the MySQL client with `mysql -u YOUR_LOCAL_USER -p` and run `SOURCE bcd_mysql_starter.sql` from the repository directory.
3. On a fresh database, the final query should return `SHP-001` and `SHP-002` with status `PLANNED` and `batch_registered = 0`. You can rerun the script without resetting the seeded records.
4. Run `sql/001_create_batch_drafts.sql` after the starter to create the batch draft table. In the MySQL client, run `SOURCE sql/001_create_batch_drafts.sql` from the repository directory.
5. Run `SOURCE sql/002_add_batch_draft_hash.sql` once per database to add storage for the exact batch record bytes and SHA-256 digest. Existing draft rows are preserved.
6. Run `SOURCE sql/003_add_batch_registration_receipt.sql` once per database before trying Hardhat registration. It adds fields for the confirmed receipt and supplier wallet.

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
