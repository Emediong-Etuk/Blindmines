/**
 * pnpm sepolia:e2e — play a mixed batch of real rounds so the stats, latency and audit have data.
 *
 * Scenarios (cycled across E2E_PLAYERS derived wallets, players run in parallel):
 *   quick        Quick round, 1 tx (all levels, 1..8 tiles)
 *   cashout      Classic: reveal 1–3 batches then cash out (auto-settle if a mine is hit)
 *   untilMine    Classic: reveal one tile at a time until a mine (auto-settle) or kMax
 *   cancel       Classic: cancel at k = 0 (full refund)
 *   idle         Classic: reveal once then walk away → the keeper settles after the 30-min idle timeout
 *   overcap      request 150 cUSDT (> 100 cap) → refunded in the same tx, lastError = 2
 *   unfunded     request more than the wallet holds → silent zero, nothing taken, lastError = 1
 * Then (E2E_FINALIZE=1, default) runs the keeper until every round is published and attested.
 *
 * Env: E2E_ROUNDS (64) · E2E_PLAYERS (6) · E2E_LABEL ("v1") · E2E_FINALIZE (1) · E2E_FINALIZE_ONLY (0)
 * Every tx → proofs/sepolia-runs.jsonl; click→result samples → proofs/latency-samples.jsonl
 */
import { FhevmType } from "@fhevm/hardhat-plugin";
import * as fs from "fs";
import { ethers, fhevm, network } from "hardhat";
import * as path from "path";

import { KMAX_BY_LEVEL } from "./lib/levels";
import { runKeeperOnce } from "../../keeper/src/core";
import { Ctx, IS_SEPOLIA, OUT, cUSDT, decrypt64, fmt, getCtx, myBalance, playRound, sendLogged, sleep, fresh, retryNet, retryStale } from "./lib/context";
import { Actor, actor, prepare } from "./lib/wallets";

const ROUNDS = Number(process.env.E2E_ROUNDS ?? 64);
const PLAYERS = Number(process.env.E2E_PLAYERS ?? 6);
const LABEL = process.env.E2E_LABEL ?? "v1";
const FINALIZE = process.env.E2E_FINALIZE !== "0";
const SCENARIOS = ["quick", "cashout", "quick", "untilMine", "quick", "cancel", "cashout", "quick", "idle", "overcap", "quick", "unfunded"] as const;
type Scenario = (typeof SCENARIOS)[number];

type Sample = { ts: string; network: string; action: string; level: number; tiles: number; encryptMs: number; txMs: number; decryptMs: number; totalMs: number; txHash: string };
const samples: Sample[] = [];
const sampleFile = path.join(OUT, "latency-samples.jsonl");
function sample(s: Omit<Sample, "ts" | "network">) {
  const full = { ts: new Date().toISOString(), network: network.name, ...s };
  samples.push(full);
  fs.appendFileSync(sampleFile, JSON.stringify(full) + "\n");
}

const rnd = (n: number) => Math.floor(Math.random() * n);
function randomTiles(k: number, exclude = 0) {
  const free = [...Array(25).keys()].filter((i) => !(exclude & (1 << i))).sort(() => Math.random() - 0.5);
  return free.slice(0, k).reduce((m, i) => (m | (1 << i)) >>> 0, 0);
}

async function decryptHit(ctx: Ctx, who: Actor, roundId: bigint) {
  const r = await retryStale(() => ctx.game.getRound(roundId, fresh()));
  return retryStale(() => fhevm.userDecryptEbool(r.lastHit, ctx.gameAddr, who));
}

/** reveal → result shown (decrypt lastHit) */
async function revealTimed(ctx: Ctx, who: Actor, roundId: bigint, level: number, tiles: number) {
  const t0 = Date.now();
  const { rc } = await sendLogged("BlindMines.reveal", "BlindMines", () => ctx.game.connect(who).reveal(roundId, tiles), { roundId });
  const t1 = Date.now();
  const hit = await decryptHit(ctx, who, roundId);
  const t2 = Date.now();
  sample({ action: "reveal", level, tiles: popcount(tiles), encryptMs: 0, txMs: t1 - t0, decryptMs: t2 - t1, totalMs: t2 - t0, txHash: rc.hash });
  return hit;
}

async function settleTimed(ctx: Ctx, who: Actor, roundId: bigint, level: number, action: string) {
  const t0 = Date.now();
  const { rc } = await sendLogged(`BlindMines.settle(${action})`, "BlindMines", () => ctx.game.connect(who).settle(roundId), { roundId });
  const t1 = Date.now();
  const payout = await decrypt64((await retryStale(() => ctx.game.getRound(roundId, fresh()))).payout, ctx.gameAddr, who);
  const t2 = Date.now();
  sample({ action: `settle:${action}`, level, tiles: 0, encryptMs: 0, txMs: t1 - t0, decryptMs: t2 - t1, totalMs: t2 - t0, txHash: rc.hash });
  return payout;
}

function popcount(x: number) {
  let c = 0;
  for (let v = x >>> 0; v; v &= v - 1) c++;
  return c;
}

async function playScenario(ctx: Ctx, who: Actor, sc: Scenario, i: number): Promise<string> {
  const level = i % 3;
  const kMax = KMAX_BY_LEVEL[level];
  const stake = [cUSDT(1), cUSDT(5), cUSDT(10), cUSDT(25)][i % 4];
  switch (sc) {
    case "quick": {
      const k = 1 + rnd(Math.min(8, kMax));
      const tiles = randomTiles(k);
      const t0 = Date.now();
      const r = await playRound(ctx, "BlindMines", who, stake, level, tiles, true, "play(quick)");
      const t1 = Date.now();
      const payout = await decrypt64((await retryStale(() => ctx.game.getRound(r.roundId, fresh()))).payout, ctx.gameAddr, who);
      const t2 = Date.now();
      sample({ action: "quick", level, tiles: k, encryptMs: r.encryptMs, txMs: t1 - t0 - r.encryptMs, decryptMs: t2 - t1, totalMs: t2 - t0, txHash: r.rc.hash });
      return `#${r.roundId} quick L${level} k=${k} stake=${fmt(stake)} payout=${fmt(payout)}`;
    }
    case "cashout":
    case "untilMine":
    case "idle":
    case "cancel": {
      const t0 = Date.now();
      const r = await playRound(ctx, "BlindMines", who, stake, level, 0, false, `play(${sc})`);
      sample({ action: "play", level, tiles: 0, encryptMs: r.encryptMs, txMs: Date.now() - t0 - r.encryptMs, decryptMs: 0, totalMs: Date.now() - t0, txHash: r.rc.hash });
      if (sc === "cancel") return `#${r.roundId} cancel → ${fmt(await settleTimed(ctx, who, r.roundId, level, "cancel"))}`;
      let opened = 0;
      let clicks = 0;
      const batches = sc === "cashout" ? 1 + rnd(3) : sc === "idle" ? 1 : kMax;
      for (let b = 0; b < batches && clicks < kMax; b++) {
        const k = sc === "cashout" ? Math.min(1 + rnd(3), kMax - clicks) : 1;
        const tiles = randomTiles(k, opened);
        const hit = await revealTimed(ctx, who, r.roundId, level, tiles);
        opened |= tiles;
        clicks += k;
        if (hit) {
          await settleTimed(ctx, who, r.roundId, level, "mine");
          return `#${r.roundId} ${sc} L${level} mine after ${clicks}`;
        }
        if (sc === "untilMine" && clicks >= 6) break; // keep the batch affordable
      }
      if (sc === "idle") return `#${r.roundId} idle L${level} (left for the keeper)`;
      return `#${r.roundId} ${sc} L${level} k=${clicks} → ${fmt(await settleTimed(ctx, who, r.roundId, level, "cashout"))}`;
    }
    case "overcap":
    case "unfunded": {
      const bal = await myBalance(ctx, who);
      const req = sc === "overcap" ? cUSDT(150) : bal + cUSDT(1);
      const r = await playRound(ctx, "BlindMines", who, req, level, 1, true, `play(${sc})`);
      const errH = await retryStale(() => ctx.game.lastError(who.address, fresh()));
      const code = await retryStale(() => fhevm.userDecryptEuint(FhevmType.euint8, errH, ctx.gameAddr, who));
      const after = await myBalance(ctx, who);
      return `#${r.roundId} ${sc} req=${fmt(req)} lastError=${code} balance ${fmt(bal)}→${fmt(after)}`;
    }
  }
}

async function finalize(ctx: Ctx) {
  const publicDecrypt = async (handles: string[]) => {
    const r = await retryNet(() => fhevm.publicDecrypt(handles));
    return { abiEncodedClearValues: r.abiEncodedClearValues, decryptionProof: r.decryptionProof };
  };
  const keeper = await actor(ctx, `keeper-e2e-${LABEL}`, 5);
  await prepare(ctx, keeper, { minEth: "0.05" });
  for (let pass = 0; pass < 400; pass++) {
    if (!IS_SEPOLIA) {
      await ethers.provider.send("evm_increaseTime", [31 * 60]);
      await ethers.provider.send("hardhat_mine", ["0x62"]); // 98 blocks
    }
    const acts = await runKeeperOnce({
      signer: keeper,
      game: ctx.gameAddr,
      publicDecrypt,
      maxActions: 100,
      log: (a) => {
        console.log(`  keeper ${a.action} #${a.roundId} ${a.result}`);
        if (a.txHash) fs.appendFileSync(path.join(OUT, IS_SEPOLIA ? "sepolia-runs.jsonl" : "mock-runs.jsonl"), JSON.stringify({ ...a, script: "sepolia-e2e(keeper)", network: network.name }) + "\n");
      },
    });
    // Read at "latest": keeper txs don't go through sendLogged, so fresh() would pin an ever older block, and
    // public nodes refuse reads more than 128 blocks back ("archive requests").
    const next = Number(await retryStale(() => ctx.game.nextRoundId()));
    let open = 0;
    for (let id = 1; id < next; id++) if (Number((await retryStale(() => ctx.game.getRound(id))).status) !== 4) open++;
    console.log(`keeper pass ${pass}: ${acts.length} action(s), ${open} round(s) not attested yet`);
    if (open === 0) return;
    if (IS_SEPOLIA) await sleep(60_000);
  }
}

async function main() {
  const ctx = await getCtx();
  if (process.env.E2E_FINALIZE_ONLY === "1") {
    // Resume after an interrupted finalize: no player actions, so idle rounds stay for the keeper to settle.
    console.log(`[${ctx.label}] e2e: finalize only on ${ctx.gameAddr}`);
    return finalize(ctx);
  }
  console.log(`[${ctx.label}] e2e: ${ROUNDS} rounds, ${PLAYERS} players on ${ctx.gameAddr}`);
  const players: Actor[] = [];
  for (let p = 0; p < PLAYERS; p++) {
    const a = await actor(ctx, `e2e-player-${p}-${LABEL}`, 11 + p);
    await prepare(ctx, a, { minEth: "0.05", cusdt: cUSDT(400), operators: [ctx.gameAddr] });
    players.push(a);
  }
  const started = Date.now();
  // Sepolia: players in parallel (each derived wallet has its own NonceManager).
  // Mock: sequential — the FHEVM mock replays coprocessor events per block and cannot follow concurrent txs.
  const runAll = async (fns: (() => Promise<void>)[]) => {
    if (IS_SEPOLIA) await Promise.all(fns.map((f) => f()));
    else for (const f of fns) await f();
  };
  await runAll(
    players.map((who, p) => async () => {
      // Stagger the start so 10 players don't open their connections in the same second.
      if (IS_SEPOLIA) await sleep(p * 4000);
      // A round left ACTIVE by an earlier, interrupted run: the player settles it (players may settle any time).
      if (IS_SEPOLIA) {
        try {
          const leftover = await retryStale(() => ctx.game.activeRound(who.address, fresh()));
          if (leftover !== 0n) {
            console.log(`  [p${p}] settling its round #${leftover} left over from an interrupted run`);
            await sendLogged("BlindMines.settle(leftover)", "BlindMines", () => ctx.game.connect(who).settle(leftover), { roundId: leftover });
          }
        } catch (e) {
          console.log(`  [p${p}] leftover settle failed: ${(e as Error).message.slice(0, 200)}`);
        }
      }
      // An idle round blocks its player for the 30-min timeout, so each player runs its idle scenario last;
      // the keeper settles it during finalize.
      const mine: number[] = [];
      for (let i = p; i < ROUNDS; i += PLAYERS) mine.push(i);
      mine.sort((a, b) => Number(SCENARIOS[a % SCENARIOS.length] === "idle") - Number(SCENARIOS[b % SCENARIOS.length] === "idle"));
      for (const i of mine) {
        const sc = SCENARIOS[i % SCENARIOS.length];
        try {
          // an idle round must be settled before this player can start another one
          const active = await retryStale(() => ctx.game.activeRound(who.address, fresh()));
          if (active !== 0n) {
            if (!IS_SEPOLIA) {
              await ethers.provider.send("evm_increaseTime", [31 * 60]);
              await sendLogged("BlindMines.settle(idle-by-stranger)", "BlindMines", () => ctx.game.connect(players[(p + 1) % PLAYERS]).settle(active), { roundId: active });
            } else {
              // Idle scenarios run last, so an active round here is not one we left on purpose (e.g. a tx from an
              // interrupted run that mined late). The player settles it and carries on.
              console.log(`  [p${p}] settling unexpected active round #${active}`);
              await sendLogged("BlindMines.settle(unexpected-active)", "BlindMines", () => ctx.game.connect(who).settle(active), { roundId: active });
            }
          }
          console.log(`  [p${p}] ${await playScenario(ctx, who, sc, i)}`);
        } catch (e) {
          console.log(`  [p${p}] scenario ${sc} #${i} failed: ${(e as Error).message.slice(0, 200)}`);
        }
      }
    }),
  );
  console.log(`play phase done in ${((Date.now() - started) / 60000).toFixed(1)} min; ${samples.length} latency samples`);
  if (FINALIZE) await finalize(ctx);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
