# Member 3 frontend

Next.js App Router and React, with JavaScript pages and ethers.js v6.

## Start the frontend

Open PowerShell in this folder.

```powershell
npm.cmd ci
npm.cmd run dev
```

Open the Local URL printed by Next.js.

## Browser demo

The Batches and Shipments tabs use sample records saved in browser storage. Search for CHK-2026-0003 and open its custody history. Switch to Puchong Restaurant and receive T-002 with 38 of 40 cases to demonstrate a discrepancy.

## Hardhat and MetaMask

Use the team's running Hardhat node at http://127.0.0.1:8545 (chain ID 31337) and a browser with MetaMask. Use an account registered in that deployment. Copy the values from the deployment's frontend.env to a new .env.local in this frontend folder. The ABI snapshots are in src/abi. If the team changes a contract interface, replace its snapshot with the fresh export.

Select Local blockchain to query a registered lot or use the actions enabled for your wallet role. CHK-2026-0003 is the team's integration lot and needs to exist on the current node. On a fresh node with only Member 1's seed, try CHK-2026-0001. Register and Dispatch accept the SHA-256 digest supplied for the record. The team API is needed to create database drafts and persist confirmed transactions from this UI.

