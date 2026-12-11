"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createWalletClient, type Address, type Hex, type WalletClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { useAccount, useWalletClient } from "wagmi";
import { useAccountModal, useChainModal, useConnectModal } from "@rainbow-me/rainbowkit";
import { chain, publicClient, transport } from "@/lib/chain";
import { createBurner, forgetBurner, loadBurner, markOnboarded, type BurnerRecord } from "@/lib/burner";
import { lazySdk, loadFhe } from "@/lib/fhe-lazy";
import { ERC7984Abi } from "@blind-mines/shared";
import { ADDRESSES, CHAIN_ID } from "@/lib/config";
import { ensureOperator, explain, isOperator, type Ctx } from "@/lib/game";
import { defer } from "@/lib/defer";
import { AccountContext, INITIAL_STEPS as INITIAL, type AccountState, type Mode, type OnboardSteps, type StepState } from "./account-ctx";

export function AccountProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<Mode>(null);
  const [burner, setBurner] = useState<BurnerRecord>();
  const [steps, setSteps] = useState<OnboardSteps>(INITIAL);
  const [stepError, setStepError] = useState<string>();
  const wagmi = useAccount();
  const { data: wagmiWallet } = useWalletClient();
  const { openConnectModal } = useConnectModal();
  const { openAccountModal } = useAccountModal();
  const { openChainModal } = useChainModal();
  const bg = useRef(false);

  // Restore a guest session on load; prefer a connected wallet if the user chose it.
  useEffect(() => {
    let live = true;
    loadBurner().then(async (b) => {
      if (!b || localStorage.getItem("bm:mode") === "wallet" || !live) return;
      setBurner(b);
      setMode("guest");
      if (b.onboardedAt) return;
      // The page was left while /api/onboard was running. The server finishes the grant anyway, so look for it on
      // chain instead of leaving the guest stuck; if nothing arrives, offer the retry card.
      setSteps((s) => ({ ...s, funding: "running" }));
      const funded = await waitForGrant(b.address, () => live);
      if (!live) return;
      if (funded) {
        await markOnboarded();
        setBurner({ ...b, onboardedAt: Date.now() });
        setSteps((s) => ({ ...s, funding: "done" }));
      } else {
        setSteps((s) => ({ ...s, funding: "error" }));
        setStepError("Funding did not finish. Try again.");
      }
    });
    return () => {
      live = false;
    };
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
      return { pc, wc: walletClient, sdk: lazySdk(pc, walletClient), account: address, game: g };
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
        const fhe = await loadFhe();
        const sdk = await c.sdk();
        await fhe.warmUp(sdk);
        step("wasm", "done");
        if (silent || (await isOperator(c.pc, c.account, c.game))) {
          step("operator", "running");
          await ensureOperator(c);
          step("operator", "done");
        }
        if (silent) {
          step("permit", "running");
          const contracts = [c.game, ADDRESSES.cUSDT, ...(ADDRESSES.naiveMines ? [ADDRESSES.naiveMines] : [])];
          if (!(await sdk.permits.hasPermit(contracts))) await sdk.permits.grantPermit(contracts);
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
    void loadFhe().then((m) => m.disposeSdk(burner?.address));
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

  const chainOk = wagmi.chainId === CHAIN_ID;
  const value = useMemo<AccountState>(
    () => ({
      loaded: true,
      mode,
      address,
      burner,
      steps,
      stepError,
      ready,
      walletConnected: wagmi.isConnected,
      walletAddress: wagmi.address,
      chainOk,
      ctx,
      startGuest,
      chooseWallet,
      signOutGuest,
      topUp,
      openConnect: () => openConnectModal?.(),
      openAccount: () => openAccountModal?.(),
      openChain: () => openChainModal?.(),
    }),
    [mode, address, burner, steps, stepError, ready, wagmi.isConnected, wagmi.address, chainOk, ctx, startGuest, chooseWallet, signOutGuest, topUp, openConnectModal, openAccountModal, openChainModal],
  );
  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>;
}

/**
 * Polls for the onboarding grant (Sepolia ETH, then a cUSDT balance) for up to ~2 minutes; gives up after ~1 minute if
 * no ETH arrived (the request most likely never reached the server). ETH alone counts at the end.
 */
async function waitForGrant(address: Address, live: () => boolean): Promise<boolean> {
  const pc = publicClient();
  let eth = 0n;
  for (let i = 0; i < 24 && live() && !(i >= 12 && eth === 0n); i++) {
    try {
      const [wei, handle] = await Promise.all([
        pc.getBalance({ address }),
        pc.readContract({ address: ADDRESSES.cUSDT, abi: ERC7984Abi, functionName: "confidentialBalanceOf", args: [address] }),
      ]);
      eth = wei;
      if (wei > 0n && !/^0x0+$/.test(handle as Hex)) return true;
    } catch {
      /* RPC hiccup: try again */
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
  return eth > 0n;
}
