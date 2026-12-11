# Fieldlog — Group 7

Blockchain assignment for tracing a chicken batch from a supplier through a distribution centre to restaurants. The team uses MySQL 8.4 for off-chain data, Member 1's Hardhat contracts for batch registration and custody events, and Member 4's evidence and withdrawal contracts.

## Quick Start

Use Windows PowerShell with Node.js 22 LTS, MySQL 8.4 and MetaMask. Run the commands from the repository root.

1. **First run.** [Install dependencies and configure MySQL](#run-the-integrated-app).
2. **Terminal A.** Start Hardhat and leave this terminal running.

   ```powershell
   npm.cmd --prefix hardhat run node -- --hostname 127.0.0.1
   ```

3. **Terminal B.** Deploy, seed and export the contracts once per fresh Hardhat node. Then start the frontend.

   ```powershell
   npm.cmd --prefix hardhat run setup:local
   npm.cmd --prefix frontend run dev -- --hostname 127.0.0.1
   ```

4. **Browser.** Open [Fieldlog](http://127.0.0.1:3000), or the URL printed by Next.js. In MetaMask, select **Hardhat Local** with RPC URL `http://127.0.0.1:8545` and chain ID `31337`. Import a [local test account](#wallets-and-role-workspaces) and click **Connect MetaMask**.

If Hardhat is still running with the contracts deployed, start from the frontend command in step 3.

## Team workflow

Use `main` to run the combined Fieldlog demo or start a new topic branch.

| Member | Owns | Handoff |
| --- | --- | --- |
| 1 | `hardhat/`, core contracts, roles, and deployment | Run contract tests and regenerate the deployment addresses and ABIs when the contracts change. |
| 2 | `backend/`, `sql/`, and the Next.js API routes under `frontend/src/app/api/` | Maintain the MySQL schema, receipt verification, transfer and trace queries, and evidence uploads. |
| 3 | `frontend/src/app/`, dashboard and MetaMask flow | Use the shared API and wallet on the same deployment. Check that saved batches and transfers still appear after refresh. |
| 4 | Evidence and withdrawal contracts and screens, team demo and submission | Use the evidence digest and restaurant trace described below. Integrate and test evidence registration and withdrawal acknowledgements with the team. |

From an existing checkout, create a topic branch off `origin/main` and open its pull request against `main`.

```powershell
git fetch origin
git switch -c codex/demo-update origin/main
# Make changes, run the checks for your part, and commit.
git push -u origin codex/demo-update
```

Include the setup changes and test results in each PR. Use migrations for schema changes and refresh the committed ABI snapshots when a contract interface changes. Keep MySQL passwords in your local environment and use the public Hardhat test accounts only on the local chain.

## Run the integrated app

### First-time setup

If you need a checkout, clone the repository and open its root in PowerShell. An extracted implementation ZIP can use the same dependency commands from its root.

```powershell
git clone --branch main https://github.com/MilneB21/bcd-ass.git
Set-Location bcd-ass
```

```powershell
npm.cmd --prefix hardhat ci
npm.cmd --prefix backend ci
npm.cmd --prefix frontend ci
```

Start MySQL and apply the [starter and migrations 001–008](#local-mysql-setup). Create `frontend/.env.local` and fill in your local credentials.

```dotenv
BCD_DB_HOST=127.0.0.1
BCD_DB_PORT=3306
BCD_DB_NAME=bcd_traceability
BCD_DB_USER=your_mysql_user
BCD_DB_PASSWORD=your_mysql_password
```

Follow [Quick Start](#quick-start) from step 2. If the deployed addresses differ from the checked-in snapshots, add the address entries from `hardhat/exports/frontend.env` to `frontend/.env.local` before starting Next.js.

### After restarting Hardhat

A Hardhat restart clears the chain history and can reuse numeric IDs. Use a fresh MySQL demo schema for the new chain and update `BCD_DB_NAME` before starting Next.js. See [SETUP.md](SETUP.md) for tool installation and wallet import and the [shared interface specification](SHARED_INTERFACE_SPEC.md) for contract details.

## Assignment submission

Part 2 uses two ZIPs. Put the combined Markdown report, relative image assets and selected verification evidence in `documentation_group_7.zip`. Put the runnable source in `implementation_group_7.zip`. From the source root, this command exports only the runtime source, lockfiles, SQL and setup guides at the current commit.

```powershell
git archive --format=zip --prefix=implementation_group_7/ -o ../implementation_group_7.zip HEAD README.md SETUP.md SHARED_INTERFACE_SPEC.md bcd_mysql_starter.sql backend frontend hardhat sql
```

Keep local credentials, installed dependencies, build output, student reports and screenshots out of the code ZIP. The submitted archive opens directly to an `implementation_group_7` folder. The separate documentation ZIP opens to `documentation_group_7`.

## Wallets and role workspaces

Use **Switch account** in the header to grant Fieldlog access to additional imported demo wallets. The dropdown displays each connected wallet's organisation name from the AccessRegistry. Select a wallet by name to open its workspace. Unregistered wallets appear as viewers, with a shortened address in the dropdown.

On **Overview**, **My tasks** lists incoming deliveries, unresolved shortages, and pending withdrawal acknowledgements for the connected wallet. Opening a task jumps to its transfer or withdrawal. In **Trace batch**, **Dispatch this lot** fills in the batch ID and shows available stock and eligible destinations. **Copy lot link** opens the same trace on the same deployment. The evidence and withdrawal tabs carry over the lot code.

Use the numbered accounts printed by the local Hardhat node. Keep the demo keys on the local test network.

| Hardhat account | Organisation | What to demo |
| --- | --- | --- |
| 0 | Administrator | Register organisations and products, assign roles, and revoke access. |
| 1 | Demo Poultry Supplier | Register batches, dispatch to the distribution centre, and add quality evidence. |
| 2 | Demo Distribution Centre | Receive supplier deliveries, dispatch to restaurants, and resolve shortages. |
| 3 and 4 | Restaurant A and Restaurant B | Receive deliveries, record stock usage or a shortfall, and acknowledge withdrawals. |
| 5 | Quality Officer | Manage holds and withdrawals, verify evidence, and resolve disputes. |
| 6 | Auditor | Trace batches and review evidence. |
| 7 | Demo Cold-Chain Logistics | Update the stage of an assigned shipment and report delivery exceptions. |

## Local MySQL setup

From the repository root, open the MySQL 8.4 client with `mysql -h 127.0.0.1 -u root -p` or use MySQL Workbench. Run the starter and the numbered migrations in order. Apply each migration once per schema.

```sql
SOURCE bcd_mysql_starter.sql
SOURCE sql/001_create_batch_drafts.sql
SOURCE sql/002_add_batch_draft_hash.sql
SOURCE sql/003_add_batch_registration_receipt.sql
SOURCE sql/004_create_batch_transfers.sql
SOURCE sql/005_add_transfer_receipts.sql
SOURCE sql/006_create_batch_evidence.sql
SOURCE sql/007_add_transfer_corrections.sql
SOURCE sql/008_create_evidence_chain_registrations.sql
```

These scripts use `bcd_traceability`. To prepare a fresh schema with a different name, apply copies of the scripts with that schema name in the `CREATE DATABASE` and `USE` statements. The starter's final query checks only the original SQL fixture, `CH-001`. Register a fresh lot from the browser for the integrated demo.

## Team demo checklist

Use a fresh lot such as `CHK-2026-0006` and record the batch ID and transfer IDs returned by the current deployment.

| Check | Action and expected result |
| --- | --- |
| Batch registration | Sign as the supplier and register 100 cases of chicken fillet. **Batches** shows **Confirmed** after refresh. |
| Custody and trace | Dispatch 100 to the distribution centre and receive all 100. To test transporter updates, assign the transporter wallet during dispatch and update its stage before receipt. Send 60 to Restaurant A and 40 to Restaurant B. The batch trace lists both restaurants. |
| Dispute and correction | Restaurant A receives 60. Restaurant B reports 38 of 40, which shows **Disputed** with no accepted quantity. The sender resolves it at 38 accepted and 2 written off. **Shipments** retains the dispatch, receipt, and correction hashes. |
| Exceptions and stock usage | Use **Operations → Report exception** with a transfer ID and reason. For **Delayed** or **Missing**, leave the transfer in transit past its deadline. As a restaurant, use **Record usage** to deduct from received stock. See the [delayed-delivery CLI steps](#list-transfers-and-check-overdue-deliveries). |
| Evidence (F4) | Connect an authorised wallet, choose **Document** or **QualityCheck**, upload a sample file in **Quality evidence**, sign the registration, and verify that the original file matches while an edited copy fails. **List confirmed evidence** shows receipt-verified registrations saved to MySQL. |
| Withdrawal (F5) | As a quality officer, place/release a hold and issue a withdrawal after dispatching to two restaurants. Switch to Restaurant A to acknowledge; the officer then sees one acknowledged and one pending recipient. Restaurant B acknowledges, and the officer closes the notice. Withdrawn stock stays withdrawn. |

The local Chrome rehearsal used lot `CHK-2026-9901` with Hardhat test wallets and MySQL 8.4. It verified registration, a transporter update, both restaurant transfers, an exception report, the 40-to-38 correction, stock usage, and evidence registration. The original evidence file matched and the edited file failed. Both restaurants acknowledged the withdrawal before the quality officer closed it. Use a new lot for each deployment and save its transaction references and screenshots.

The verification run passed 61 Hardhat tests, 4 backend tests, frontend lint, and the production build. Run these checks from the repository root.

```powershell
npm.cmd --prefix hardhat test
npm.cmd --prefix backend test
npm.cmd --prefix frontend run lint
npm.cmd --prefix frontend run build
```

On Windows, run the checks one at a time if the machine runs low on memory. For a smaller production build worker pool, set `$env:CIRCLE_NODE_TOTAL = '3'` and `$env:RAYON_NUM_THREADS = '2'` in the build terminal.

## Backend CLI reference

The CLI examples use lot `CHK-2026-0003` in the default local MySQL schema, `bcd_traceability`. Use the team demo above to test through the browser.

### Read a draft from Node.js

Run these PowerShell commands from the repository directory after creating a local draft. Enter the MySQL password when prompted. Set `BCD_DB_USER` before running the check if you use a MySQL account other than `root`.

```powershell
npm.cmd --prefix backend ci
npm.cmd --prefix backend run read-draft -- CHK-2026-0003
```

For a newly created draft, expect `submissionStatus: "pending"` and `onChainBatchId: null`. The query returns product ID and quantity as decimal strings to preserve their MySQL integer precision. The shared Next.js app can call `readBatchDraft` with its server-side MySQL connection pool.

### Create a draft and hash it

Apply the SQL migrations and start the seeded Hardhat node before creating a draft. From the repository directory, run `npm.cmd --prefix backend run create-draft -- CHK-2026-0003 "C:\path\to\hardhat\exports"`. This creates a sample draft for 100 cases of chicken. The backend reads the unit for product `1` from `BatchRegistry.getProduct` before hashing the draft. Use a fresh lot code if you repeat it.

The command returns `submissionStatus: "pending"`, a null on-chain ID, and a `dataHash` in the contract's `0x`-prefixed format. The digest covers the exact saved UTF-8 record bytes. Registration checks the product unit again when verifying the receipt.

### Register and verify a draft on Hardhat

In Member 1's `hardhat/` directory, start the node with `npm.cmd run node`. Keep it running and execute `npm.cmd run setup:local` in another terminal for the fresh node. That deploys the contracts, loads the demo roles and product, and generates deployment exports. The seed uses `CHK-2026-0001`; create a different lot through the backend.

From the backend repo directory, run `npm.cmd --prefix backend run register-draft -- CHK-2026-0003 "C:\path\to\hardhat\exports"`. This demo command uses the local Hardhat supplier to sign the transaction and checks the resulting receipt before updating the pending row. Expect the returned status to be `confirmed` with a batch ID and transaction hash.

To verify an already-submitted transaction, use `npm.cmd --prefix backend run confirm-draft -- CHK-2026-0003 "C:\path\to\hardhat\exports" 0xTRANSACTION_HASH`. A matching retry returns the same saved result. Restarting a local Hardhat node clears its chain history, so use a fresh demo database for a new chain when you need to register the same lots again.

### Dispatch a confirmed batch to the distribution centre

Keep the Hardhat node that registered the batch running. From the backend repo directory run `npm.cmd --prefix backend run dispatch-draft -- CHK-2026-0003 "C:\path\to\hardhat\exports"`. The demo sends the draft's full quantity from its supplier to the distribution centre, with an arrival deadline 24 hours after Hardhat's pending block time.

The command checks the successful `TransferCreated` receipt and saves the batch ID, transfer ID, sender and receiver wallets, quantity, deadline and transaction reference in `batch_transfers`. Expect `custodyStatus: "InTransit"`. To verify an already-submitted dispatch again, run `npm.cmd --prefix backend run confirm-transfer -- CHK-2026-0003 "C:\path\to\hardhat\exports" 0xDISPATCH_TX_HASH`. Reusing the same receipt keeps one MySQL row.

### Receive a transfer

Run `npm.cmd --prefix backend run receive-transfer -- CHK-2026-0003 "C:\path\to\hardhat\exports" TRANSFER_ID`, substituting the ID printed by dispatch. The command uses the saved destination wallet to sign the local delivery. It verifies the `ReceiptConfirmed` event and saves the reported and accepted quantities, receipt transaction reference, and `Received` status.

To verify an existing delivery transaction again, run `npm.cmd --prefix backend run confirm-delivery -- CHK-2026-0003 "C:\path\to\hardhat\exports" TRANSFER_ID 0xDELIVERY_TX_HASH`. A matching retry returns the saved receipt without adding another transfer.

Once the distribution centre has received the stock, dispatch 60 of the 100 cases to Restaurant A with `npm.cmd --prefix backend run dispatch-restaurant -- CHK-2026-0003 "C:\path\to\hardhat\exports" A 60`. Receive that delivery with `receive-transfer` using the new transfer ID. The remaining 40 cases at the distribution centre are available for the Restaurant B demo.

### Report a receipt discrepancy

Dispatch 40 cases to Restaurant B with `npm.cmd --prefix backend run dispatch-restaurant -- CHK-2026-0003 "C:\path\to\hardhat\exports" B 40`. Use the resulting transfer ID in `npm.cmd --prefix backend run dispute-transfer -- CHK-2026-0003 "C:\path\to\hardhat\exports" TRANSFER_ID 38`.

The backend verifies the receiver's `ReceiptDisputed` event and saves its transaction reference. Expect 40 sent, 38 reported, a null accepted quantity, and `Disputed` status. Restaurant B has zero credited stock for this transfer until a correction is recorded on chain. Use `confirm-delivery` with the dispute transaction hash if you need to verify the same event again.

### Trace a batch to its restaurant destinations

Run `npm.cmd --prefix backend run trace-batch -- CHK-2026-0003 "C:\path\to\hardhat\exports"`. The trace uses Hardhat's `getBatchRecipients` for the restaurant list, so a restaurant appears as soon as a dispatch reaches the chain. It then attaches MySQL transfer records and receipt references for each address. An empty transfer list means the destination is on chain and its dispatch is still waiting to be verified into MySQL.

### List transfers and check overdue deliveries

Run `npm.cmd --prefix backend run list-transfers -- CHK-2026-0003 "C:\path\to\hardhat\exports"` for all saved transfers, including the supplier-to-distribution-centre leg. Each in-transit row uses Hardhat's `isOverdue` check. An overdue transfer stays in transit until a receipt is recorded.

For a delayed-delivery demo, create and register a fresh lot, then pass `30` as the last argument to `dispatch-draft` to set a 30-second deadline. Keep the transfer open, wait past the deadline and mine a block on the local node with `evm_mine`. Run `list-transfers` again and check `isOverdue: true`.

### Resolve a disputed receipt

Run `npm.cmd --prefix backend run resolve-transfer -- CHK-2026-0003 "C:\path\to\hardhat\exports" TRANSFER_ID` for Restaurant B's disputed transfer. This local demo uses the sender to accept the receiver's reported quantity. Expect `Resolved`, 38 accepted and 2 written off. The dispatch, disputed receipt and correction remain separately identifiable by their transaction hashes. To retry verification without resubmitting, run `confirm-correction` with the same lot, exports path, transfer ID and the existing correction transaction hash.

## Member 2 handoff

The Next.js routes below call the shared backend modules. The wallet submits transactions and the server verifies their receipts before updating MySQL.

| Route | Backend function |
| --- | --- |
| `GET /api/batches/{lotCode}` | `readBatchDraft` |
| `POST /api/batches` | `createBatchDraft` and draft reuse |
| `POST /api/batches/{lotCode}/confirm` | `confirmBatchRegistration` |
| `GET /api/batches/{lotCode}/transfers` | `readBatchTransfers` |
| `POST /api/batches/{lotCode}/transfers` | `confirmTransfer`, `confirmDelivery`, or `confirmCorrection` |
| `GET /api/batches/{lotCode}/trace` | `readBatchTrace` |
| `POST /api/batches/{lotCode}/evidence` | `storeBatchEvidence` or `verifyBatchEvidence` |
| `GET /api/batches/{lotCode}/evidence/confirm` | `listConfirmedEvidence`: evidence entries with verified on-chain receipts |
| `POST /api/batches/{lotCode}/evidence/confirm` | `confirmEvidenceOnChain`: verify `txHash` and `kind` (`Document` or `QualityCheck`) against the chain, saved file, and batch before writing a confirmation |

The integrated custody states are `InTransit`, `Received`, `Disputed` and `Resolved`. The backend verifies `BatchRegistered`, `TransferCreated`, `ReceiptConfirmed`, `ReceiptDisputed` and `CorrectionRecorded` using the exported ABIs. Contract IDs are decimal strings at the API boundary, and deadlines and dates are Unix seconds.

### Member 4 integration (F4 and F5)

1. Member 2's existing multipart evidence upload stores the bytes in `batch_evidence` and returns a `batchId` and SHA-256 `dataHash`. Member 4's **Quality evidence** screen signs `EvidenceRegistry.registerDocument` or `recordQualityCheck`, then sends the successful transaction hash to the `/evidence/confirm` route. That route independently checks the receipt, contract, event, chain ID, original bytes, and batch association before storing the chain reference in `batch_evidence_chain_registrations` (migration 008). If the wallet transaction succeeds but MySQL confirmation fails, use **Retry MySQL receipt verification**.
2. To verify a file, select its evidence kind and on-chain record ID. The screen asks the blockchain for the original SHA-256 commitment, then compares a selected candidate file through the existing evidence API. A matching digest proves the bytes have not changed; it does **not** prove the certificate's issuer or reported temperature is truthful.
3. `WithdrawalManager` uses `CustodyLedger.getBatchRecipients` at issuance, including restaurant destinations still in transit or disputed. The quality officer wallet can hold/release stock or issue a permanent withdrawal; the target restaurant wallets acknowledge, and an officer closes the notice only after every recipient has acknowledged. Holds and withdrawals block further dispatch/usage. All withdrawal statuses and acknowledgements are read from the blockchain, not a separate MySQL table. [Frontend walkthrough](frontend/README.md#member-4-evidence-and-withdrawals)

### Prompt to paste into your agent

```text
I'm Member [1, 2, 3 or 4] in Group 7. Start from main in
MilneB21/bcd-ass. Read the root and frontend READMEs, the
shared interface spec, and the current Hardhat exports. Use the same
Hardhat deployment for the backend and MetaMask, and MySQL 8.4 with all
eight migrations applied.

Work on my member's part.
- Member 1: maintain the core contracts and roles. Regenerate the deployment
  addresses and ABIs after a contract change.
- Member 2: maintain the MySQL migrations and Next.js receipt verification,
  batch, transfer, trace, and evidence routes.
- Member 3: use the existing API and wallet flow for the dashboard. Verify
  that confirmed batches and shipments still appear after refreshing.
- Member 4: use the evidence API's SHA-256 digest and batch ID for the evidence
  contract. Use the trace API's restaurant wallets for withdrawals. Test an
  acknowledged notice and a pending one.

Use a fresh demo lot and the batch and transfer IDs from the current node.
Put changes on a topic branch, open a PR against main, and report the tests and setup steps for the team.
```

## Store and check batch evidence

Run `npm.cmd --prefix backend run store-evidence -- CHK-2026-0003 "C:\path\to\sample.txt"`. The prototype saves the original bytes in MySQL off-chain, linked to the confirmed batch ID, and returns a SHA-256 `dataHash` that Member 4 can register on chain. It supports files under 16 MiB. Storing identical bytes for the same batch reuses the existing record.

Run `npm.cmd --prefix backend run verify-evidence -- CHK-2026-0003 "C:\path\to\sample.txt" 0xDIGEST`, using the returned digest. Expect `matches: true` for the original and `matches: false` for a changed copy. This command compares file bytes with the saved digest. Use **Quality evidence** in the connected frontend to commit that digest to `EvidenceRegistry`, verify the receipt into MySQL, and compare files with the on-chain commitment.

## Prepare the submission

Follow the assignment and Moodle instructions for the final deadline. Use the team's clean rehearsal to collect verified transaction hashes, UI screenshots, and test results. Package the Markdown setup and feature documentation in `documentation_group_7.zip`. Package the frontend, backend, SQL migrations, Hardhat source, and lockfiles in `implementation_group_7.zip`, excluding `node_modules`, generated build folders, and local credential files.
