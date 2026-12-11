"use client";

import {
  BaseError,
  ContractFunctionRevertedError,
  decodeEventLog,
  type Address,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
  type WalletClient,
} from "viem";
import { BlindMinesAbi, ERC7984Abi, Level } from "@blind-mines/shared";
import type { ZamaSDK } from "@zama-fhe/sdk";
import { ADDRESSES, CHAIN_ID } from "./config";
import { loadFhe } from "./fhe-lazy";

export const Status = { NONE: 0, ACTIVE: 1, SETTLED: 2, PUBLISHED: 3, ATTESTED: 4 } as const;
export type StatusT = (typeof Status)[keyof typeof Status];
export const STATUS_NAMES = ["NONE", "ACTIVE", "SETTLED", "PUBLISHED", "ATTESTED"] as const;

export type RoundView = {
  id: bigint;
  player: Address;
  level: Level;
  status: StatusT;
  clicks: number;
  openedMask: number;
  lastActionAt: bigint;
  settledBlock: bigint;
  boardClear: number;
  board: Hex;
  stake: Hex;
  locked: Hex;
  alive: Hex;
  lastHit: Hex;
  payout: Hex;
};

export type Ctx = { pc: PublicClient; wc: WalletClient; sdk: () => Promise<ZamaSDK>; account: Address; game: Address };

/** Same ABI shape for both games (they share MinesCore). */
const GAME_ABI = BlindMinesAbi;
const OPERATOR_TTL_S = 30 * 24 * 3600;

export const ERROR_TEXT: Record<number, string> = {
  0: "",
  1: "Not enough cUSDT. Nothing was taken.",
  2: "Max stake is 100 cUSDT. Your bet was refunded in the same transaction.",
  3: "House limit reached. Your bet was refunded in the same transaction.",
};

// ─────────────────────────────────────────── reads ───────────────────────────────────────────

// ───────────────────────────── read-after-write on a load-balanced RPC ─────────────────────────────
// The node answering a read can be a block behind the one that mined our transaction, and would then return the
// pre-transaction state (an empty round, an old balance handle). For 30 s after each receipt we wait for, reads are
// pinned to that receipt's block and retried while a node lacks it; after that they go back to "latest" (public
// nodes refuse reads more than 128 blocks back).
let pinBlock = 0n;
let pinnedAt = 0;
const PIN_MS = 30_000;
function noteReceiptBlock(b: bigint) {
  if (b >= pinBlock) {
    pinBlock = b;
    pinnedAt = Date.now();
  }
}
const LAGGING = /header not found|unknown block|block not found|not (yet )?available|missing trie node|after last accepted/i;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function readFresh<T>(pc: PublicClient, params: any): Promise<T> {
  for (let i = 0; ; i++) {
    const pin = pinBlock > 0n && Date.now() - pinnedAt < PIN_MS ? { blockNumber: pinBlock } : {};
    try {
      return (await pc.readContract({ ...params, ...pin })) as T;
    } catch (e) {
      if (i >= 5 || !LAGGING.test(String((e as Error)?.message ?? e))) throw e;
      await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
    }
  }
}

export async function readRound(pc: PublicClient, game: Address, id: bigint): Promise<RoundView> {
  const r = (await readFresh(pc, { address: game, abi: GAME_ABI, functionName: "getRound", args: [id] })) as {
    player: Address;
    level: number;
    status: number;
    clicks: number;
    openedMask: number;
    lastActionAt: bigint;
    settledBlock: bigint;
    boardClear: number;
    board: Hex;
    stake: Hex;
    locked: Hex;
    alive: Hex;
    lastHit: Hex;
    payout: Hex;
  };
  return { id, ...r, level: r.level as Level, status: r.status as StatusT };
}

export async function activeRoundOf(pc: PublicClient, game: Address, who: Address): Promise<bigint> {
  return await readFresh<bigint>(pc, { address: game, abi: GAME_ABI, functionName: "activeRound", args: [who] });
}

export async function isOperator(pc: PublicClient, holder: Address, operator: Address): Promise<boolean> {
  return await readFresh<boolean>(pc, {
    address: ADDRESSES.cUSDT,
    abi: ERC7984Abi,
    functionName: "isOperator",
    args: [holder, operator],
  });
}

// ─────────────────────────────────────────── writes ──────────────────────────────────────────

async function assertChain(wc: WalletClient) {
  const id = await wc.getChainId();
  if (id !== CHAIN_ID) throw new UserFacingError(`Wrong network: switch your wallet to Sepolia (chain ${CHAIN_ID}).`);
}

export class UserFacingError extends Error {}

/** simulate → send → wait. Always simulates first so a revert is explained before any signature. */
async function send(
  ctx: Pick<Ctx, "pc" | "wc" | "account">,
  req: { address: Address; abi: readonly unknown[]; functionName: string; args: readonly unknown[] },
): Promise<{ receipt: TransactionReceipt; hash: Hex; ms: number }> {
  await assertChain(ctx.wc);
  const t0 = performance.now();
  try {
    // Simulate with the wallet client's own account object, not the bare address: viem carries the simulated
    // account into `request`, and a bare address makes writeContract ask the RPC node to sign
    // (eth_sendTransaction), which fails for a guest burner ("unknown account").
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { request } = await ctx.pc.simulateContract({ ...(req as any), account: ctx.wc.account ?? ctx.account });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const hash = await ctx.wc.writeContract(request as any);
    const receipt = await ctx.pc.waitForTransactionReceipt({ hash, pollingInterval: 1_500, timeout: 180_000 });
    noteReceiptBlock(receipt.blockNumber);
    if (receipt.status !== "success") throw new UserFacingError("The transaction reverted on-chain.");
    return { receipt, hash, ms: performance.now() - t0 };
  } catch (e) {
    throw new UserFacingError(explain(e));
  }
}

// One approval in flight per account: background setup and the first Play click can both ask for it.
const operatorInFlight = new Map<string, Promise<Hex | null>>();

export async function ensureOperator(ctx: Ctx): Promise<Hex | null> {
  const key = `${ctx.account}:${ctx.game}`.toLowerCase();
  const running = operatorInFlight.get(key);
  if (running) return running;
  const p = (async () => {
    if (await isOperator(ctx.pc, ctx.account, ctx.game)) return null;
    const until = Math.floor(Date.now() / 1000) + OPERATOR_TTL_S;
    const { hash } = await send(ctx, {
      address: ADDRESSES.cUSDT,
      abi: ERC7984Abi,
      functionName: "setOperator",
      args: [ctx.game, until],
    });
    return hash;
  })().finally(() => operatorInFlight.delete(key));
  operatorInFlight.set(key, p);
  return p;
}

/** "Revoke operator": sets the expiry to now. */
export async function revokeOperator(ctx: Ctx): Promise<Hex> {
  const { hash } = await send(ctx, {
    address: ADDRESSES.cUSDT,
    abi: ERC7984Abi,
    functionName: "setOperator",
    args: [ctx.game, Math.floor(Date.now() / 1000)],
  });
  return hash;
}

export type PlayResult = {
  roundId: bigint;
  hash: Hex;
  receipt: TransactionReceipt;
  encryptMs: number;
  txMs: number;
  settled: boolean;
};

export async function play(
  ctx: Ctx,
  opts: { stake: bigint; level: Level; tiles: number; quick: boolean },
): Promise<PlayResult> {
  if (opts.quick && opts.tiles === 0) throw new UserFacingError("Pick at least one tile for a Quick round.");
  const enc = await (await loadFhe()).encryptU64(await ctx.sdk(), ctx.game, ctx.account, opts.stake);
  const { receipt, hash, ms } = await send(ctx, {
    address: ctx.game,
    abi: GAME_ABI,
    functionName: "play",
    args: [enc.handle, enc.inputProof, opts.level, opts.tiles, opts.quick],
  });
  const started = parseEvents(receipt, ctx.game).find((e) => e.eventName === "RoundStarted");
  if (!started) throw new UserFacingError("Bet mined but no RoundStarted event was found.");
  const roundId = (started.args as { roundId: bigint }).roundId;
  const settled = parseEvents(receipt, ctx.game).some((e) => e.eventName === "RoundSettled");
  return { roundId, hash, receipt, encryptMs: enc.ms, txMs: ms, settled };
}

export async function reveal(ctx: Ctx, roundId: bigint, tiles: number) {
  return send(ctx, { address: ctx.game, abi: GAME_ABI, functionName: "reveal", args: [roundId, tiles] });
}

export async function settle(ctx: Ctx, roundId: bigint) {
  return send(ctx, { address: ctx.game, abi: GAME_ABI, functionName: "settle", args: [roundId] });
}

export async function publishBoard(ctx: Pick<Ctx, "pc" | "wc" | "account" | "game">, roundId: bigint) {
  return send(ctx, { address: ctx.game, abi: GAME_ABI, functionName: "publishBoard", args: [roundId] });
}

/** Public-decrypt the board through the relayer and submit it with the KMS proof. */
export async function attestBoard(ctx: Ctx, roundId: bigint, board: Hex) {
  const { abiEncodedClearValues, decryptionProof } = await (await loadFhe()).publicDecrypt(await ctx.sdk(), [board]);
  return send(ctx, {
    address: ctx.game,
    abi: GAME_ABI,
    functionName: "attestBoard",
    args: [roundId, abiEncodedClearValues, decryptionProof],
  });
}

// ───────────────────────────────────────── decryption ────────────────────────────────────────

export type PrivateView = {
  stake?: bigint;
  alive?: boolean;
  lastHit?: boolean;
  payout?: bigint;
  lastError?: number;
};

export async function decryptRound(ctx: Ctx, r: RoundView, withError = false): Promise<PrivateView> {
  const items: { handle: Hex; contract: Address }[] = [
    { handle: r.stake, contract: ctx.game },
    { handle: r.alive, contract: ctx.game },
  ];
  if (!isZeroHandle(r.lastHit)) items.push({ handle: r.lastHit, contract: ctx.game });
  if (r.status >= Status.SETTLED && !isZeroHandle(r.payout)) items.push({ handle: r.payout, contract: ctx.game });
  let errHandle: Hex | undefined;
  if (withError) {
    errHandle = await readFresh<Hex>(ctx.pc, {
      address: ctx.game,
      abi: GAME_ABI,
      functionName: "lastError",
      args: [ctx.account],
    });
    if (!isZeroHandle(errHandle)) items.push({ handle: errHandle, contract: ctx.game });
  }
  const v = await (await loadFhe()).userDecrypt(await ctx.sdk(), items);
  const big = (h: Hex) => (h in v ? BigInt(v[h] as bigint) : isZeroHandle(h) ? 0n : undefined);
  const bool = (h: Hex) => (h in v ? Boolean(v[h]) : undefined);
  return {
    stake: big(r.stake),
    alive: bool(r.alive),
    lastHit: isZeroHandle(r.lastHit) ? undefined : bool(r.lastHit),
    payout: r.status >= Status.SETTLED ? big(r.payout) : undefined,
    lastError: errHandle ? Number(big(errHandle) ?? 0n) : undefined,
  };
}

export async function decryptBalance(ctx: Ctx): Promise<bigint> {
  const h = await readFresh<Hex>(ctx.pc, {
    address: ADDRESSES.cUSDT,
    abi: ERC7984Abi,
    functionName: "confidentialBalanceOf",
    args: [ctx.account],
  });
  if (isZeroHandle(h)) return 0n;
  const v = await (await loadFhe()).userDecrypt(await ctx.sdk(), [{ handle: h, contract: ADDRESSES.cUSDT }]);
  return BigInt(v[h] as bigint);
}

// ─────────────────────────────────────────── helpers ─────────────────────────────────────────

export const isZeroHandle = (h: Hex | undefined) => !h || /^0x0*$/.test(h);

export function parseEvents(receipt: TransactionReceipt, game: Address) {
  const out: { eventName: string; args: Record<string, unknown> }[] = [];
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== game.toLowerCase()) continue;
    try {
      const ev = decodeEventLog({ abi: GAME_ABI, data: log.data, topics: log.topics });
      out.push({ eventName: ev.eventName, args: ev.args as unknown as Record<string, unknown> });
    } catch {
      /* not ours */
    }
  }
  return out;
}

const REVERT_TEXT: Record<string, string> = {
  RoundAlreadyActive: "You already have a round in progress. Finish it first.",
  QuickRoundNeedsTiles: "Pick at least one tile for a Quick round.",
  NoTiles: "Pick at least one tile.",
  TilesOutOfRange: "That tile is not on the board.",
  TileAlreadyOpened: "That tile is already open.",
  TooManyTiles: "That would open more tiles than this risk level allows.",
  NotPlayer: "Only the player can do that (anyone can settle after 30 minutes idle).",
  WrongStatus: "The round is not in the right state for that.",
  NotIdleYet: "The round is not idle yet: only the player can settle it for 30 minutes.",
  RevealDelayNotElapsed: "The board can be published 96 blocks (~19 min) after settlement.",
  EnforcedPause: "New bets are paused. You can still finish open rounds.",
  InvalidKMSSignatures: "The decryption proof was rejected.",
  ReentrancyGuardReentrantCall: "Re-entrancy blocked.",
};

export function explain(e: unknown): string {
  if (e instanceof UserFacingError) return e.message;
  if (e instanceof BaseError) {
    const revert = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError) {
      const name = revert.data?.errorName ?? "";
      return REVERT_TEXT[name] ?? `The contract rejected this (${name || revert.reason || "revert"}).`;
    }
    const msg = e.shortMessage || e.message;
    if (/User rejected|denied/i.test(msg)) return "You rejected the signature. Nothing was sent.";
    if (/insufficient funds/i.test(msg)) return "Not enough Sepolia ETH for gas. Use “Top up gas”.";
    if (/chain/i.test(msg) && /mismatch|switch/i.test(msg)) return `Switch your wallet to Sepolia (chain ${CHAIN_ID}).`;
    return msg;
  }
  const m = (e as Error)?.message ?? String(e);
  if (/timeout|timed out/i.test(m)) return "The relayer or RPC timed out. Please retry: nothing was lost.";
  return m;
}
