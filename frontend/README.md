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

The Batches and Shipments tabs use sample records saved in browser storage. Search for CHK-2026-0003 and open its custody history. Switch to Puchong Restaurant and receive T-002 with 38 of 40 cases to demonstrate a discrepancy.

## Hardhat and MetaMask

Use the team's running Hardhat node at http://127.0.0.1:8545 (chain ID 31337) and a browser with MetaMask. Use an account registered in that deployment. Copy the values from the deployment's frontend.env to a new .env.local in this frontend folder. The ABI snapshots are in src/abi. If the team changes a contract interface, replace its snapshot with the fresh export.

Select **Local blockchain** to query a registered lot or use actions for your wallet role. On a fresh node with Member 1's seed, trace `CHK-2026-0001`. Use the MySQL database paired with the running deployment. If you reset the chain, use a fresh demo database for the new deployment.

To register a batch, connect a supplier wallet, select **Register batch**, and use a fresh lot such as `CHK-2026-0006`. The server saves the draft and returns the exact dates, quantity, and SHA-256 digest used in the wallet call. After signing, the server verifies the receipt and marks the row confirmed in MySQL. Open **Batches**, enter the new lot code, and check the on-chain batch ID and **Confirmed** status. If the wallet request was declined or the connection dropped, resubmit the same draft details to reuse the draft or recover the confirmed receipt.

For the other wallet actions, use the corresponding backend CLI commands to verify and save their receipts.

