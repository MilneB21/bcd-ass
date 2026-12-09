# Member 3 frontend

Next.js App Router and React, with JavaScript pages and ethers.js v6.

## Start the frontend

Open PowerShell in this folder.

```powershell
npm.cmd ci
npm.cmd run dev
```

Open the Local URL printed by Next.js.

## Read a batch from MySQL

Apply the [MySQL starter and migrations](../README.md#local-mysql-setup), then run `npm.cmd --prefix backend ci` from the repository root so Next.js can use the shared backend modules.

Add these settings to `frontend/.env.local` and restart the frontend. Use your local MySQL account. Prefer an account with read access to `batch_drafts` for this lookup.

```dotenv
BCD_DB_HOST=127.0.0.1
BCD_DB_PORT=3306
BCD_DB_NAME=bcd_traceability
BCD_DB_USER=your_mysql_user
BCD_DB_PASSWORD=your_mysql_password
```

If a password contains a literal dollar sign, escape it with a backslash in `.env.local`. Next.js keeps these values on the server, and Git ignores the file.

Open the **Batches** tab to look up a saved lot. It loads `CHK-2026-0003` by default. You can also run `Invoke-RestMethod http://localhost:3000/api/batches/CHK-2026-0003` from PowerShell using the port Next.js printed. An existing lot returns its MySQL row, including the on-chain batch ID and submission status. The route returns HTTP 404 if the lot is missing.

## Browser demo

Use **Browser demo** on the Batches or Shipments tab to open sample records saved in browser storage. In that mode, search for CHK-2026-0003 and open its custody history. Switch to Puchong Restaurant and receive T-002 with 38 of 40 cases to demonstrate a discrepancy.

## Hardhat and MetaMask

Use the team's running Hardhat node at http://127.0.0.1:8545 (chain ID 31337) and a browser with MetaMask. Use an account registered in that deployment. If deployment addresses differ from the checked-in snapshots, add the address entries from `hardhat/exports/frontend.env` to your existing `.env.local`. The ABI snapshots are in `src/abi`. If the team changes a contract interface, replace its snapshot with the fresh export.

Click **Connect MetaMask** on the login screen. The connected wallet opens its own workspace. Use the organisation-name dropdown to switch between connected wallets, or **Switch account** to connect another demo wallet. Operational roles open actions through **Operations**. Viewers and auditors trace through **Traceability**. On a fresh node, trace `CHK-2026-0001`. Use the MySQL database paired with the running deployment. If you reset the chain, use a fresh demo database for the new deployment. [Demo wallet roles](../README.md#wallets-and-role-workspaces)

To register a batch, connect a supplier wallet, select **Register batch**, and use a fresh lot such as `CHK-2026-0006`. The server saves the draft and returns the exact dates, quantity, and SHA-256 digest used in the wallet call. After signing, the server verifies the receipt and marks the row confirmed in MySQL. Open **Batches**, enter the new lot code, and check the on-chain batch ID and **Confirmed** status. If the wallet request was declined or the connection dropped, resubmit the same draft details to reuse the draft or recover the confirmed receipt.

## Verify browser transfers

Apply all eight backend migrations to the MySQL database you use with the running Hardhat node. If you used the table-copy setup for `bcd_wallet_demo`, apply migrations 004 through 008 to that schema as well (and ensure the evidence migration's parent tables exist).

From **Operations**, sign a dispatch as the supplier, then sign delivery as the distribution centre using the returned transfer ID. For a dispute, sign a receipt with a count below the dispatched quantity and provide a reason. Resolve it as the sender or quality officer. Each action sends its transaction hash to the server for verification and MySQL storage. If that step fails after signing, use **Retry MySQL sync** with the saved transaction.

Open **Shipments** to check the saved rows. The **Browser demo** button opens the sample workflow. **Trace batch** reads current chain state.

| Route | What it does |
| --- | --- |
| `GET /api/batches/{lotCode}/transfers` | Lists verified transfers and the current overdue indicator |
| `POST /api/batches/{lotCode}/transfers` | Verifies `txHash` for action `dispatch`, `delivery` (including a dispute), or `correction`. Include `transferId` as a decimal string for delivery and correction. |
| `GET /api/batches/{lotCode}/trace` | Returns the restaurant destinations from Hardhat and their MySQL transfer records |

## Member 4 evidence and withdrawals

Connect MetaMask to the team's local Hardhat network and open **Evidence** or **Withdrawals** in the sidebar. The links depend on your wallet role. The contract snapshots and addresses in `src/abi` must match the currently running node, including `EvidenceRegistry` and `WithdrawalManager`.

### Evidence registration and verification (F4)

1. Register a batch as the supplier and confirm it in MySQL first. Select that lot in **Feature 4 · Quality evidence** with a supplier, transporter, distribution centre, restaurant, or quality officer wallet.
2. Choose **Document** for a certificate or **QualityCheck** for an inspection file and its reported temperature and pass/fail outcome. Choose the original file and sign. The app first saves the bytes in MySQL, then commits their SHA-256 digest on chain, then verifies the receipt into `batch_evidence_chain_registrations`.
3. Click **List confirmed evidence** to see record IDs. To check integrity, select the same kind and record ID, choose the original file and **Check file integrity**. Repeat with an edited copy: the first must match and the second must fail. This detects changes in file bytes; it does not authenticate an issuer or independently validate a measurement.
4. If the blockchain step succeeded but the server/database sync failed, use **Retry MySQL receipt verification** without signing a second transaction.

### Holds, withdrawals and acknowledgements (F5)

1. Dispatch a demo batch to both restaurant addresses before issuing a withdrawal. Either destination can be in transit, received or disputed; the ledger includes all three states in the recipient snapshot.
2. Connect the quality officer wallet and open **Feature 5 · Product withdrawals**. Enter the lot and reason, optionally place/release a hold, and **Issue withdrawal**. That action permanently marks the batch Withdrawn and emits notices for every known restaurant recipient.
3. Connect Restaurant A, load the lot, and **Acknowledge withdrawal**. Switch back to the quality officer to confirm A is acknowledged while Restaurant B remains pending.
4. Connect Restaurant B and acknowledge; switch back to the quality officer and **Close withdrawal**. Closure is disabled until all notified restaurants acknowledge. It never makes the batch Active again.

### Evidence API contract

| Route | Request/response |
| --- | --- |
| `POST /api/batches/{lotCode}/evidence` | Multipart `file`: save bytes and return confirmed `batchId` and SHA-256 `dataHash`. For an integrity check, also include `dataHash`: returns `actualHash`, `matches` and `storedEvidenceIntact` without replacing the stored file. |
| `POST /api/batches/{lotCode}/evidence/confirm` | JSON `{ "txHash": "0x…", "kind": "Document" }` (or `QualityCheck`): checks the real transaction receipt, event, contract, signer, batch and stored file bytes, then persists and returns its confirmed on-chain record ID. |
| `GET /api/batches/{lotCode}/evidence/confirm` | Lists evidence records with verified receipts for the current chain and contract. |

Run `npm.cmd --prefix backend test` from the repository root for the backend evidence receipt tests, and `npm.cmd --prefix hardhat test` for the Solidity tests. Run the full browser demo with an actual MySQL service and MetaMask before submitting; automated tests do not replace that end-to-end rehearsal.

