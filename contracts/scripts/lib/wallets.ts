/**
 * Actors used by the proof scripts.
 *  Sepolia: owner = DEPLOYER_PK; every other actor is derived deterministically from it
 *           (keccak256(deployerKey ‖ label)), so re-runs reuse the same wallets and only one key must be funded.
 *           Derived wallets are topped up with ETH from the owner when they run low.
 *  Mock:    Hardhat's test signers.
 */
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { NonceManager, Wallet } from "ethers";
import { ethers } from "hardhat";

import { Ctx, IS_SEPOLIA, cUSDT, mintAndWrap, myBalance, registerNonceManager, sendLogged, setOperator } from "./context";

export type Actor = HardhatEthersSigner;

export function derive(label: string): Wallet {
  const pk = process.env.DEPLOYER_PK;
  if (!pk) throw new Error("DEPLOYER_PK not set");
  const key = ethers.keccak256(ethers.concat([pk.startsWith("0x") ? pk : `0x${pk}`, ethers.toUtf8Bytes(`blind-mines:${label}`)]));
  return new Wallet(key, ethers.provider);
}

/** Returns a signer for `label` (derived on Sepolia, indexed test signer on the mock). */
export async function actor(ctx: Ctx, label: string, mockIndex: number): Promise<Actor> {
  if (!IS_SEPOLIA) return ctx.signers[mockIndex];
  const w = derive(label);
  // HardhatEthersSigner-compatible enough for our use (address, sendTransaction, signTypedData).
  const nm = new NonceManager(w);
  registerNonceManager(w.address, nm);
  const s = nm as unknown as Actor;
  (s as unknown as { address: string }).address = w.address;
  return s;
}

/** Make sure `who` has at least `minEth` (Sepolia) and exactly-or-more `minCusdt`, and has approved `operators`. */
export async function prepare(
  ctx: Ctx,
  who: Actor,
  opts: { minEth?: string; cusdt?: bigint; exactCusdt?: bigint; operators?: string[] } = {},
) {
  if (IS_SEPOLIA) {
    // SCRIPT_ETH_SCALE shrinks every top-up when Sepolia fees are low (e.g. 0.05 → 0.0025 at scale 0.05).
    const scale = BigInt(Math.round(Number(process.env.SCRIPT_ETH_SCALE ?? "1") * 1_000_000));
    const min = (ethers.parseEther(opts.minEth ?? "0.02") * scale) / 1_000_000n;
    const buffer = (ethers.parseEther("0.005") * scale) / 1_000_000n;
    const bal = await ethers.provider.getBalance(who.address);
    if (bal < min) {
      await sendLogged("eth.topup", "ETH", () => ctx.deployer.sendTransaction({ to: who.address, value: min - bal + buffer }));
    }
  }
  if (opts.cusdt !== undefined || opts.exactCusdt !== undefined) {
    const have = await myBalance(ctx, who);
    const want = opts.exactCusdt ?? opts.cusdt!;
    if (opts.exactCusdt !== undefined && have > opts.exactCusdt) {
      throw new Error(`${who.address} holds ${have} units, more than the exact ${opts.exactCusdt} required — use a fresh label`);
    }
    if (have < want) await mintAndWrap(ctx, ctx.deployer, who.address, want - have);
  }
  for (const op of opts.operators ?? []) await setOperator(ctx, who, op);
}

export const DEFAULT_PLAYER_CUSDT = cUSDT(1_000);
