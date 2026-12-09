import { useCallback, useEffect, useRef, useState } from "react";
import { BrowserProvider, Contract, getAddress } from "ethers";
import access from "../abi/accessRegistry.json";
import registry from "../abi/batchRegistry.json";
import custody from "../abi/custodyLedger.json";
import deployment from "../abi/deployment.json";

const addresses = {
  access:process.env.NEXT_PUBLIC_ACCESS_REGISTRY_ADDRESS || deployment.contracts.AccessRegistry,
  batch:process.env.NEXT_PUBLIC_BATCH_REGISTRY_ADDRESS || deployment.contracts.BatchRegistry,
  ledger:process.env.NEXT_PUBLIC_CUSTODY_LEDGER_ADDRESS || deployment.contracts.CustodyLedger,
};
const signedInKey = "fieldlog-wallet-session";
const roleNames = new Map(Object.entries(deployment.roles).map(([name, id]) => [id, name]));
const demoNames = new Map(deployment.accounts.map(account => [getAddress(account.address), account.name]));

function rememberLogin(signedIn) {
  try {
    if (signedIn) sessionStorage.setItem(signedInKey, "yes");
    else sessionStorage.removeItem(signedInKey);
  } catch { /* The session can continue without browser storage. */ }
}

export function useWalletSession() {
  const [session, setSession] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const version = useRef(0);
  const promptOpen = useRef(false);
  const wantsSession = useRef(false);

  const connect = useCallback(async ({ request = true, changePermissions = false, selectedAddress } = {}) => {
    const id = ++version.current;
    const current = () => version.current === id;
    setError("");
    setBusy(true);
    setSession(null);
    promptOpen.current = request;
    try {
      const wallet = window.ethereum;
      if (!wallet) throw new Error("Open Fieldlog in the browser where MetaMask is installed.");
      if (changePermissions) {
        await wallet.request({ method: "wallet_requestPermissions", params: [{ eth_accounts: {} }] });
      }
      const accounts = await wallet.request({ method: request && !changePermissions ? "eth_requestAccounts" : "eth_accounts" });
      if (!accounts.length) throw new Error("Select an account in MetaMask and connect it to Fieldlog.");
      if (!current()) return;
      wantsSession.current = true;
      rememberLogin(true);
      const provider = new BrowserProvider(wallet);
      if ((await provider.getNetwork()).chainId !== BigInt(deployment.chainId)) {
        throw new Error("Select Hardhat Local in MetaMask, then connect again.");
      }
      if ((await provider.getCode(addresses.access)) === "0x") {
        throw new Error("Fieldlog contracts were not found. Check the local Hardhat deployment.");
      }
      const permittedAccounts = [...new Set(accounts.map(getAddress))];
      const address = selectedAddress ? getAddress(selectedAddress) : permittedAccounts[0];
      if (!permittedAccounts.includes(address)) throw new Error("This account is no longer connected to Fieldlog.");
      const signer = await provider.getSigner(address);
      const roles = new Contract(addresses.access, access.abi, provider);
      const [org, active, organisations] = await Promise.all([
        roles.getOrganisation(address),
        roles.isActive(address),
        Promise.allSettled(permittedAccounts.map(account => roles.getOrganisation(account))),
      ]);
      const accountNames = Object.fromEntries(permittedAccounts.map((account, index) => {
        const result = organisations[index];
        const name = result.status === "fulfilled" ? result.value.name : demoNames.get(account);
        return [account, name || `${account.slice(0, 6)}…${account.slice(-4)}`];
      }));
      if (current()) setSession({
        access: new Contract(addresses.access, access.abi, signer),
        address, accounts: permittedAccounts, accountNames, org: org.name, role: active ? roleNames.get(org.role) ?? "VIEWER" : "VIEWER",
        batch: new Contract(addresses.batch, registry.abi, signer),
        ledger: new Contract(addresses.ledger, custody.abi, signer),
      });
    } catch (e) {
      if (current()) setError(Number(e.code) === 4001 ? "Connection cancelled. Connect your wallet to continue." : e.shortMessage || e.message);
    } finally {
      if (current()) {
        promptOpen.current = false;
        setBusy(false);
      }
    }
  }, []);

  useEffect(() => {
    const wallet = window.ethereum;
    try { wantsSession.current = sessionStorage.getItem(signedInKey) === "yes"; } catch {}
    function refresh() {
      if (wantsSession.current && !promptOpen.current) void connect({ request: false });
    }
    wallet?.on?.("accountsChanged", refresh);
    wallet?.on?.("chainChanged", refresh);
    const invalidate = () => { version.current++; };
    const frame = requestAnimationFrame(refresh);
    return () => {
      invalidate();
      cancelAnimationFrame(frame);
      wallet?.removeListener?.("accountsChanged", refresh);
      wallet?.removeListener?.("chainChanged", refresh);
    };
  }, [connect]);

  function signOut() {
    version.current++;
    promptOpen.current = false;
    wantsSession.current = false;
    rememberLogin(false);
    setSession(null);
    setBusy(false);
    setError("");
  }
  return { session, busy, error, connect, signOut };
}
