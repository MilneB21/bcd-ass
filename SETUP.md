# Group 7 – Environment Setup Tutorial

This guide sets up a Windows PC to run the **Blockchain-Based Food Ingredient Supply Chain Traceability System** (Group 7, BCD). After it, you can compile and test the Solidity contracts, run a local blockchain, deploy the contracts, and connect MetaMask.

- How to use the contracts: [`hardhat/README.md`](hardhat/README.md)
- Shared field names and IDs: [`SHARED_INTERFACE_SPEC.md`](SHARED_INTERFACE_SPEC.md)

Time needed: about 30–45 minutes the first time.

---

## 1. What you need

| Tool | Version | Needed for | Required? |
|---|---|---|---|
| Windows | 10 or 11 | Tested OS (the commands below are PowerShell) | – |
| [Visual Studio Code](https://code.visualstudio.com/) | latest | Editor and terminals | Yes |
| [Git](https://git-scm.com/download/win) | 2.40 or newer | Getting the team repository | Yes |
| [nvm-windows](https://github.com/coreybutler/nvm-windows/releases) | latest | Installing and switching Node versions | Recommended |
| **Node.js** | **22 LTS** | Hardhat, scripts, frontend | Yes |
| npm | comes with Node 22 (v10+) | Installing packages | Yes |
| [MetaMask](https://metamask.io/download/) | latest browser extension (Chrome, Edge or Firefox) | Signing transactions as each demo role | Yes, for the demo |
| **Database: one of** ⚠️ *pending discussion* | | Off-chain database (Member 2's part) | Yes, for the full system |
| ↳ [MySQL Community Server](https://dev.mysql.com/downloads/installer/) + MySQL Workbench | 8.4 LTS | Used by Member 2's current starter (`codex/mysql-starter`) | Option A |
| ↳ [PostgreSQL](https://www.postgresql.org/download/windows/) + pgAdmin 4 | 16 or newer | Named in `SHARED_INTERFACE_SPEC.md` | Option B |
| Internet connection | – | First `npm install` and the first compile, which downloads the Solidity compiler | First time only |

> **Why Node 22 and not the newest Node?** The project uses Hardhat 2, which supports Node 22 and 24 LTS. Odd-numbered versions (23, 25) show an "unsupported" warning and can cause problems such as compiler download failures (`HH501`). Use Node 22 so everyone on the team has the same setup.

---

## 2. Install the tools

### 2.1 Visual Studio Code

1. Install VS Code from <https://code.visualstudio.com/>. During setup, tick **"Add to PATH"**.
2. Open VS Code and go to **Extensions** (`Ctrl+Shift+X`). Install:

| Extension | ID | Why |
|---|---|---|
| **Solidity** by Nomic Foundation | `NomicFoundation.hardhat-solidity` | Syntax highlighting, errors and go-to-definition for `.sol` files |
| ESLint *(optional)* | `dbaeumer.vscode-eslint` | Linting for the Next.js frontend |
| Prettier *(optional)* | `esbenp.prettier-vscode` | Code formatting |

> Install only one Solidity extension. The Juan Blanco "solidity" extension conflicts with the Nomic Foundation one.

### 2.2 Git

1. Install Git for Windows from <https://git-scm.com/download/win> and keep the default options.
2. Open a new terminal and set your name and email. Use the email linked to your GitHub account.

```powershell
git config --global user.name "Your Name"
git config --global user.email "you@example.com"
git --version
```

### 2.3 Node.js 22 LTS (via nvm-windows)

nvm-windows lets you keep other Node versions and switch to 22 for this project.

1. **If Node is already installed** (check with `node -v`), uninstall it first from *Settings → Apps*. nvm-windows needs to manage Node itself.
2. Download `nvm-setup.exe` from <https://github.com/coreybutler/nvm-windows/releases> and install it.
3. Open **PowerShell as Administrator** and run:

```powershell
nvm install 22
nvm use 22
node -v     # should print v22.x.x
npm -v      # should print 10.x.x or newer
```

4. Close the terminal and open a normal (non-admin) one.

> **Don't want nvm?** Install the **22.x LTS** Windows installer from <https://nodejs.org/en/download> instead.

**If PowerShell says "running scripts is disabled on this system"** when you run `npm` or `npx`, run this once:

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

### 2.4 MetaMask

1. Install the MetaMask extension from <https://metamask.io/download/> in Chrome, Edge or Firefox.
2. Create a wallet. **Use it for this project only.** You'll import public Hardhat test accounts into it (section 6). Those accounts must never hold real funds.

### 2.5 Database: MySQL or PostgreSQL ⚠️ *pending discussion*

> **Pending discussion:** the group hasn't picked the database yet. Member 2's starter uses **MySQL 8.4**, but `SHARED_INTERFACE_SPEC.md` (§1, §9) says **PostgreSQL**, and the proposal allows either. Install **only the one the group agrees on**. Until then, use MySQL (Option A), because that's the only one with a ready starter script. This section and the spec will be updated once the group decides.

#### Option A: MySQL 8.4 LTS

1. Download **MySQL Installer for Windows** from <https://dev.mysql.com/downloads/installer/>.
2. Choose **Custom** and install **MySQL Server 8.4** and **MySQL Workbench**.
3. Keep port `3306` and set a root password you'll remember. You can also create a local user for the project.
4. Load the starter database by following the **Local MySQL setup** steps in Member 2's `README.md` and `bcd_mysql_starter.sql` (repository branch `codex/mysql-starter`).

```powershell
mysql --version      # if not found, add "C:\Program Files\MySQL\MySQL Server 8.4\bin" to PATH
```

#### Option B: PostgreSQL 16 or newer

1. Download the **EDB installer for Windows** from <https://www.postgresql.org/download/windows/>.
2. Keep the default components: **PostgreSQL Server**, **pgAdmin 4** and **Command Line Tools**. You can skip Stack Builder.
3. Keep port `5432` and set a password for the `postgres` user.
4. Create the project database in pgAdmin (*Databases → Create → Database…*, name `bcd_traceability`) or from the command line:

```powershell
psql --version       # if not found, add "C:\Program Files\PostgreSQL\<version>\bin" to PATH
psql -U postgres -c "CREATE DATABASE bcd_traceability;"
```

5. There is **no PostgreSQL starter script yet**. If the group picks PostgreSQL, Member 2 converts `bcd_mysql_starter.sql`. The MySQL-only parts it uses are:

| MySQL (starter) | PostgreSQL equivalent |
|---|---|
| `ENUM('A','B')` column | `TEXT` + `CHECK (col IN ('A','B'))`, or `CREATE TYPE ... AS ENUM` |
| `INT UNSIGNED` / `BIGINT UNSIGNED` | `INTEGER` / `BIGINT` (+ `CHECK (col >= 0)` if needed) |
| `DATETIME` | `TIMESTAMP` (or `TIMESTAMPTZ`) |
| `BINARY(32)` (tx hash) | `BYTEA` (+ `CHECK (length(tx_hash) = 32)`) |
| `ON DUPLICATE KEY UPDATE ...` | `ON CONFLICT (...) DO UPDATE SET ...` or `DO NOTHING` |
| `ENGINE = InnoDB`, column `COMMENT '...'` | remove; use `COMMENT ON COLUMN` if needed |

---

## 3. Get the project

**Option A: from GitHub (recommended)**

```powershell
cd "D:\Year 3\BCD"          # any folder you like
git clone https://github.com/MilneB21/bcd-ass.git
cd bcd-ass
git checkout member1/hardhat-contracts   # until it is merged into main
```

**Option B: from the zip.** Extract it to a folder **without** OneDrive syncing, because syncing `node_modules` is very slow.

Then open the folder in VS Code (**File → Open Folder…**). The layout is:

```
bcd-ass/                       (or implementation_group_7/)
├── SETUP.md                   ← this file
├── SHARED_INTERFACE_SPEC.md   shared IDs, statuses, functions
└── hardhat/                   Solidity contracts + Hardhat project
    ├── contracts/             Roles, AccessRegistry, AccessControlled, BatchRegistry, CustodyLedger
    ├── test/                  40 tests
    ├── scripts/               seed.ts, export-abi.ts
    ├── ignition/modules/      Deployment.ts
    ├── utils/                 constants.ts, hashEvent.ts
    ├── exports/               ABIs + addresses for the frontend and API
    ├── hardhat.config.ts
    └── package.json
```

---

## 4. Install the project dependencies

In VS Code, open a terminal (**Terminal → New Terminal**) and run:

```powershell
cd hardhat
npm ci          # installs the exact versions from package-lock.json
```

Use `npm install` instead if `npm ci` complains that there is no `package-lock.json`.

What gets installed (from `hardhat/package.json`; these are the versions locked in `package-lock.json`):

| Package | Version | Purpose |
|---|---|---|
| `hardhat` | 2.30.0 | Compile, test, run the local blockchain |
| `@nomicfoundation/hardhat-toolbox-viem` | 4.1.2 | Bundles the plugins below |
| ↳ `@nomicfoundation/hardhat-viem` | 2.1.5 | viem clients in tests and scripts |
| ↳ `@nomicfoundation/hardhat-ignition` / `-ignition-viem` | 0.15.x | Deployment (`ignition/modules/Deployment.ts`) |
| ↳ `@nomicfoundation/hardhat-network-helpers` | 1.1.2 | Time travel in tests (overdue deliveries) |
| ↳ `solidity-coverage`, `hardhat-gas-reporter`, `hardhat-verify` | – | Optional tooling, not used in the demo |
| `@openzeppelin/contracts` | 5.6.1 | `AccessControl` base for roles |
| `viem` | 2.58.8 | Ethereum library used by tests and scripts |
| `typescript` / `ts-node` | 5.9.3 / 10.9.2 | Run the TypeScript config, tests and scripts |
| `chai` / `mocha` (+ `@types/*`) | 4.5.0 / 11.x | Test framework |

**Solidity compiler:** `solc 0.8.24` (set in `hardhat.config.ts`, optimizer on, 200 runs). Hardhat downloads it automatically the first time you compile. You don't install it yourself.

> Don't commit or share `node_modules/`, `artifacts/`, `cache/` or `typechain-types/`. They are rebuilt by `npm ci` and `npm run compile`, and `.gitignore` already excludes them.

---

## 5. Check that everything works

Run these inside `hardhat/`:

```powershell
node -v              # v22.x.x
npm run compile      # first run downloads solc 0.8.24, then "Compiled ... Solidity files" (or "Nothing to compile")
npm run test         # expect: 40 passing
```

If you see **40 passing**, your environment is ready.

### Run the local blockchain (two terminals)

Click the **split terminal** icon in VS Code so you have two terminals side by side.

**Terminal 1** – keep it running:

```powershell
cd hardhat
npm run node         # local chain at http://127.0.0.1:8545, chain id 31337, prints 20 test accounts
```

**Terminal 2:**

```powershell
cd hardhat
npm run setup:local  # deploy + seed sample batch CHK-2026-0001 + export ABIs/addresses
```

Type `y` if Ignition asks you to confirm the deployment to `localhost`. When it finishes, it prints three `NEXT_PUBLIC_..._ADDRESS` lines.

---

## 6. Connect MetaMask to the local chain

1. MetaMask → network menu → **Add a custom network**:

| Field | Value |
|---|---|
| Network name | Hardhat Local |
| RPC URL | `http://127.0.0.1:8545` |
| Chain ID | `31337` |
| Currency symbol | `ETH` |

2. **Import accounts #0–#7:** MetaMask → *Add account* → *Import account* → paste the private key that `npm run node` printed for that account. Rename each one after its role:

| Account | Role |
|---|---|
| #0 | Admin |
| #1 | Supplier |
| #2 | Distribution Centre |
| #3 | Restaurant A |
| #4 | Restaurant B |
| #5 | Quality Officer |
| #6 | Auditor |
| #7 | Transporter |

3. **Every time you restart `npm run node`:**
   - Run `npm run setup:local` again, because the chain starts empty.
   - In MetaMask, go to *Settings → Advanced → Clear activity tab data* for each account, or you'll get nonce errors.

> These private keys are public Hardhat test keys. Use them **only** on the local network.

---

## 7. Frontend and API (Members 2 and 3)

The frontend and API are Next.js projects that sit next to `hardhat/` in a `frontend/` folder. They use **ethers.js v6** to call the contracts (see the approved proposal, §5.2). Their exact dependencies will be in `frontend/package.json`. The usual steps:

```powershell
cd frontend
npm ci
copy ..\hardhat\exports\frontend.env .env.local   # contract addresses
# add the database connection settings to .env.local (MySQL or PostgreSQL, pending discussion; see Member 2's README)
npm run dev                                       # http://localhost:3000
```

When a `frontend/` folder exists, `npm run export` in `hardhat/` also copies the contract ABIs into `frontend/src/abi/` automatically.

---

## 8. Troubleshooting

| Problem | Fix |
|---|---|
| `node` / `npm` not recognised | Close and reopen the terminal. With nvm, run `nvm use 22` in an admin terminal. |
| "running scripts is disabled on this system" | `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` |
| Warning about an unsupported Node.js version | You're on an odd version (23, 25). Run `nvm use 22`. |
| `HH501: Couldn't download compiler` | Check your internet and Node 22, then retry. As a last resort, download `solc-windows-amd64-v0.8.24+commit.e11b9ed9.exe` from <https://binaries.soliditylang.org/windows-amd64/> into `%LOCALAPPDATA%\hardhat-nodejs\Cache\compilers-v2\windows-amd64\`. |
| `Error: listen EADDRINUSE :8545` | A node is already running. Run `netstat -ano \| findstr :8545`, then `taskkill /PID <id> /F`. |
| `nonce too high` or a stuck transaction in MetaMask | *Settings → Advanced → Clear activity tab data* for that account |
| `... address not found. Start "npx hardhat node"...` when seeding | Start `npm run node` first, then run `npm run deploy` before `npm run seed` |
| Frontend shows old contract data | Run `npm run export` again and restart `npm run dev` |
| `npm ci` very slow or `EPERM` errors | Move the project out of OneDrive or other synced folders, and close VS Code windows that lock `node_modules` |
| MetaMask shows 0 ETH on imported accounts | Make sure **Hardhat Local** (chain 31337) is the selected network and `npm run node` is running |
| `mysql` / `psql` not recognised | Add the server's `bin` folder to PATH (see section 2.5) and reopen the terminal |
| Can't connect to the database | Check the service is running: `services.msc` → *MySQL84* or *postgresql-x64-<version>* → Start. Check the port (`3306` MySQL, `5432` PostgreSQL). |

---

## 9. Setup checklist

- [ ] VS Code with the Nomic Foundation **Solidity** extension
- [ ] Git configured with your name and email
- [ ] `node -v` shows **v22.x**
- [ ] `npm ci` finished in `hardhat/`
- [ ] `npm run test` shows **40 passing**
- [ ] `npm run node` + `npm run setup:local` run without errors
- [ ] MetaMask has the **Hardhat Local** network (31337) and accounts #0–#7 imported
- [ ] The agreed database is running (⚠️ *pending discussion*): MySQL 8.4 with Member 2's starter script, **or** PostgreSQL 16+ with the `bcd_traceability` database
