"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createWalletClient, type Address, type Hex, type WalletClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { useAccount, useWalletClient } from "wagmi";
import { chain, publicClient, transport } from "@/lib/chain";
import { createBurner, forgetBurner, loadBurner, markOnboarded, type BurnerRecord } from "@/lib/burner";
import { disposeSdk, getSdk, warmUp } from "@/lib/fhe";
import { ADDRESSES, CHAIN_ID } from "@/lib/config";
import { ensureOperator, explain, isOperator, type Ctx } from "@/lib/game";
import { defer } from "@/lib/defer";

export type StepState = "idle" | "running" | "done" | "error";
export type OnboardSteps = { funding: StepState; operator: StepState; permit: StepState; wasm: StepState };
type Mode = "guest" | "wallet" | null;

type AccountState = {
  mode: Mode;
  address?: Address;
  burner?: BurnerRecord;
  steps: OnboardSteps;
  stepError?: string;
  ready: boolean;
  /** Build a game context for `game` (BlindMines by default, NaiveMines in the Lab). */
  ctx: (game?: Address) => Ctx | undefined;
  startGuest: (turnstileToken: string) => Promise<void>;
  chooseWallet: () => void;
  signOutGuest: () => Promise<void>;
  topUp: (turnstileToken: string) => Promise<string>;
};

const AccountContext = createContext<AccountState | null>(null);
const INITIAL: OnboardSteps = { funding: "idle", operator: "idle", permit: "idle", wasm: "idle" };

export function AccountProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<Mode>(null);
  const [burner, setBurner] = useState<BurnerRecord>();
  const [steps, setSteps] = useState<OnboardSteps>(INITIAL);
  const [stepError, setStepError] = useState<string>();
  const wagmi = useAccount();
  const { data: wagmiWallet } = useWalletClient();
  const bg = useRef(false);

  // Restore a guest session on load; prefer a connected wallet if the user chose it.
  useEffect(() => {
    loadBurner().then((b) => {
      if (b && localStorage.getItem("bm:mode") !== "wallet") {
        setBurner(b);
        setMode("guest");
      }
    });
  }, []);
  useEffect(() => {
    if (wagmi.isConnected && localStorage.getItem("bm:mode") === "wallet") return defer(() => setMode("wallet"));
  }, [wagmi.isConnected]);

  const walletClient: WalletClient | undefined = useMemo(() => {
    if (mode === "guest" && burner)
      return createWalletClient({ account: privateKeyToAccount(burner.pk as Hex), chain, transport: transport() });
    if (mode === "wallet" && wagmiWallet) return wagmiWallet as unknown as WalletClient;
    return undefined;
  }, [mode, burner, wagmiWallet]);

  const address = walletClient?.account?.address;

  const ctx = useCallback(
    (game?: Address): Ctx | undefined => {
      const g = game ?? ADDRESSES.blindMines;
      if (!walletClient || !address || !g) return undefined;
      const pc = publicClient();
      return { pc, wc: walletClient, sdk: getSdk(pc, walletClient), account: address, game: g };
    },
    [walletClient, address],
  );

  const step = (k: keyof OnboardSteps, v: StepState) => setSteps((s) => ({ ...s, [k]: v }));

  /** Background setup: WASM/keys warm-up, operator approval and decryption permit. Silent for burners. */
  const backgroundSetup = useCallback(
    async (c: Ctx, silent: boolean) => {
      if (bg.current) return;
      bg.current = true;
      try {
        step("wasm", "running");
        await warmUp(c.sdk);
        step("wasm", "done");
        if (silent || (await isOperator(c.pc, c.account, c.game))) {
          step("operator", "running");
          await ensureOperator(c);
          step("operator", "done");
        }
        if (silent) {
          step("permit", "running");
          const contracts = [c.game, ADDRESSES.cUSDT, ...(ADDRESSES.naiveMines ? [ADDRESSES.naiveMines] : [])];
          if (!(await c.sdk.permits.hasPermit(contracts))) await c.sdk.permits.grantPermit(contracts);
          step("permit", "done");
        }
      } catch (e) {
        setStepError(explain(e));
        setSteps((s) => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v === "running" ? "error" : v])) as OnboardSteps);
      } finally {
        bg.current = false;
      }
    },
    [],
  );

  const startGuest = useCallback(async (turnstileToken: string) => {
    localStorage.setItem("bm:mode", "guest");
    const b = await createBurner();
    setBurner(b);
    setMode("guest");
    if (b.onboardedAt) return;
    step("funding", "running");
    const res = await fetch("/api/onboard", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ address: b.address, turnstileToken }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      step("funding", "error");
      setStepError(body.error ?? "Onboarding failed.");
      throw new Error(body.error ?? "Onboarding failed.");
    }
    await markOnboarded();
    setBurner({ ...b, onboardedAt: Date.now() });
    step("funding", "done");
  }, []);

  // Kick off background setup once a guest burner is funded (or a wallet is connected).
  useEffect(() => {
    const c = ctx();
    if (!c) return;
    if (mode === "guest" && burner?.onboardedAt) return defer(() => void backgroundSetup(c, true));
    if (mode === "wallet") return defer(() => void backgroundSetup(c, false));
  }, [mode, burner?.onboardedAt, ctx, backgroundSetup]);

  const chooseWallet = useCallback(() => {
    localStorage.setItem("bm:mode", "wallet");
    setMode("wallet");
  }, []);

  const signOutGuest = useCallback(async () => {
    disposeSdk(burner?.address);
    await forgetBurner();
    localStorage.removeItem("bm:mode");
    setBurner(undefined);
    setMode(null);
    setSteps(INITIAL);
  }, [burner?.address]);

  const topUp = useCallback(
    async (turnstileToken: string) => {
      if (!address) throw new Error("No account.");
      const res = await fetch("/api/topup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ address, turnstileToken }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Top-up failed.");
      return body.txHash as string;
    },
    [address],
  );

  const ready =
    Boolean(address) &&
    (mode === "wallet" ? wagmi.chainId === CHAIN_ID : steps.funding !== "running" && Boolean(burner?.onboardedAt));

  const value: AccountState = {
    mode,
    address,
    burner,
    steps,
    stepError,
    ready,
    ctx,
    startGuest,
    chooseWallet,
    signOutGuest,
    topUp,
  };
  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>;
}

export function useAccountCtx(): AccountState {
  const v = useContext(AccountContext);
  if (!v) throw new Error("useAccountCtx outside AccountProvider");
  return v;
}
