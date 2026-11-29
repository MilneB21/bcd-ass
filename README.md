# BCD Traceability

Blockchain assignment for tracing a frozen chicken batch from a supplier through a distribution centre to a restaurant.

## Local MySQL setup

1. Connect to a local MySQL 8.4 server with an account that can create a database and its tables.
2. Open `bcd_mysql_starter.sql` in MySQL Workbench and execute the whole script. From the command line, open the MySQL client with `mysql -u YOUR_LOCAL_USER -p` and run `SOURCE bcd_mysql_starter.sql` from the repository directory.
3. On a fresh database, the final query should return `SHP-001` and `SHP-002` with status `PLANNED` and `batch_registered = 0`. You can rerun the script without resetting the seeded records.
4. Run `sql/001_create_batch_drafts.sql` after the starter to create the batch draft table. In the MySQL client, run `SOURCE sql/001_create_batch_drafts.sql` from the repository directory.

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
