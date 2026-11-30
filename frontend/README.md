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

Select **Local blockchain** to query a registered lot or use actions for your wallet role. On a fresh node with Member 1's seed, trace `CHK-2026-0001`. Use the MySQL database paired with the running deployment. If you reset the chain, use a fresh demo database for the new deployment.

To register a batch, connect a supplier wallet, select **Register batch**, and use a fresh lot such as `CHK-2026-0006`. The server saves the draft and returns the exact dates, quantity, and SHA-256 digest used in the wallet call. After signing, the server verifies the receipt and marks the row confirmed in MySQL. Open **Batches**, enter the new lot code, and check the on-chain batch ID and **Confirmed** status. If the wallet request was declined or the connection dropped, resubmit the same draft details to reuse the draft or recover the confirmed receipt.

## Verify browser transfers

Apply all seven backend migrations to the MySQL database you use with the running Hardhat node. If you used the table-copy setup for `bcd_wallet_demo`, apply migrations 004 through 007 to that schema as well.

From **Local blockchain**, sign a dispatch as the supplier, then sign delivery as the distribution centre using the returned transfer ID. For a dispute, sign a receipt with a count below the dispatched quantity and provide a reason. Resolve it as the sender or quality officer. Each action sends its transaction hash to the server for verification and MySQL storage. If that step fails after signing, use **Retry MySQL sync** with the saved transaction.

Open **Shipments** to check the saved rows. The **Browser demo** button opens the sample workflow. The Local blockchain trace also reads current chain state.

| Route | What it does |
| --- | --- |
| `GET /api/batches/{lotCode}/transfers` | Lists verified transfers and the current overdue indicator |
| `POST /api/batches/{lotCode}/transfers` | Verifies `txHash` for action `dispatch`, `delivery` (including a dispute), or `correction`. Include `transferId` as a decimal string for delivery and correction. |
| `GET /api/batches/{lotCode}/trace` | Returns the restaurant destinations from Hardhat and their MySQL transfer records |

## Evidence API handoff

Member 4 can send a multipart POST to `/api/batches/{lotCode}/evidence` with the file in the `file` field. The response returns the saved batch ID and `dataHash` to register on chain. To verify a candidate file without storing it, send it to the same route and include the original digest in a `dataHash` field. The response contains `matches`.

