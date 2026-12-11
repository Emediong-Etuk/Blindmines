"use client";

import { createContext, useContext } from "react";
import type { Address } from "viem";
import type { BurnerRecord } from "@/lib/burner";
import type { Ctx } from "@/lib/game";

/**
 * The account API every page uses. It lives in this light module so pages can render (and be server-rendered)
 * before the wallet stack (wagmi, RainbowKit, WalletConnect, the burner key store) is downloaded: until then
 * `providers.tsx` serves a stand-in whose actions load the stack first and then run.
 */
export type StepState = "idle" | "running" | "done" | "error";
export type OnboardSteps = { funding: StepState; operator: StepState; permit: StepState; wasm: StepState };
export type Mode = "guest" | "wallet" | null;

export type AccountState = {
  /** False until the wallet stack has loaded. */
  loaded: boolean;
  mode: Mode;
  address?: Address;
  burner?: BurnerRecord;
  steps: OnboardSteps;
  stepError?: string;
  ready: boolean;
  /** An injected / WalletConnect wallet is connected (whatever the chosen mode). */
  walletConnected: boolean;
  walletAddress?: Address;
  /** The connected wallet is on Sepolia. */
  chainOk: boolean;
  /** Build a game context for `game` (BlindMines by default, NaiveMines in the Lab). */
  ctx: (game?: Address) => Ctx | undefined;
  startGuest: (turnstileToken: string) => Promise<void>;
  chooseWallet: () => void;
  signOutGuest: () => Promise<void>;
  topUp: (turnstileToken: string) => Promise<string>;
  openConnect: () => void;
  openAccount: () => void;
  openChain: () => void;
};

export const INITIAL_STEPS: OnboardSteps = { funding: "idle", operator: "idle", permit: "idle", wasm: "idle" };

export const AccountContext = createContext<AccountState | null>(null);

export function useAccountCtx(): AccountState {
  const v = useContext(AccountContext);
  if (!v) throw new Error("useAccountCtx outside AccountProvider");
  return v;
}
