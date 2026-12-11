import { time } from "@nomicfoundation/hardhat-network-helpers";
import { expect } from "chai";
import { fhevm } from "hardhat";

import {
  Ctx,
  KMAX,
  Level,
  MAX_STAKE,
  ONE_Q16,
  TABLES,
  approveGame,
  balanceOf,
  boardOf,
  cUSDT,
  deployFixture,
  enc64,
  giveCUSDT,
  peek64,
  peek8,
  play,
  popcount,
} from "./helpers";

/**
 * Stateful fuzz: 10 players, ≥ 500 random actions (valid and hostile), against a plaintext shadow model.
 * After EVERY action:   token.balanceOf(game) == pool + Σ(stake + locked) over ACTIVE rounds
 *                       pool == model pool
 * Every 25 actions and at the end: every player's balance and lastError match the model.
 * Deterministic PRNG (seeded) so a failure is reproducible: FUZZ_SEED=<n> FUZZ_ACTIONS=<n>.
 */
describe("Invariant fuzz — escrow & balances vs shadow model", function () {
  const ACTIONS = Number(process.env.FUZZ_ACTIONS ?? 520);
  const SEED = Number(process.env.FUZZ_SEED ?? 0xb1d);

  it(`${ACTIONS} random actions across 10 players keep every invariant`, async function () {
    if (!fhevm.isMock) this.skip();
    this.timeout(1_800_000);

    // mulberry32
    let a = SEED >>> 0;
    const rand = () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)];

    const ctx: Ctx = await deployFixture({ blindPool: cUSDT(20_000), naivePool: 0n, playerBalance: 0n });
    const { game, owner, keeper } = ctx;
    const players = [ctx.alice, ctx.bob, ctx.carol, ...ctx.others.slice(0, 7)];

    // Model state
    const bal = new Map<string, bigint>();
    const err = new Map<string, bigint>();
    const funding = [cUSDT(500), cUSDT(150), cUSDT(40), cUSDT(5), 1n, 0n, cUSDT(2_000), cUSDT(300), cUSDT(60), cUSDT(1)];
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      if (funding[i] > 0n) await giveCUSDT(ctx, p, funding[i]);
      if (i !== 0) await approveGame(ctx, p, ctx.gameAddr); // fresh approvals for others
      bal.set(p.address, funding[i]);
    }
    let pool = cUSDT(20_000);
    type MR = { player: string; level: Level; stake: bigint; locked: bigint; alive: boolean; clicks: number; opened: number; board: number; lastAt: number };
    const active = new Map<bigint, MR>();
    const byPlayer = new Map<string, bigint>();
    const counts: Record<string, number> = {};
    const bump = (k: string) => (counts[k] = (counts[k] ?? 0) + 1);

    const stakeChoices = (b: bigint): bigint[] => [
      1n,
      cUSDT(1),
      cUSDT(5),
      cUSDT(25),
      MAX_STAKE,
      MAX_STAKE + 1n, // over cap
      cUSDT(3_000_000), // way over cap (and over balance)
      b, // exactly the balance
      b + 1n, // one more than the balance → silent zero
      b / 2n + 1n,
      0n, // zero bet
    ];

    const checkCore = async (step: number, what: string) => {
      const onchainPool = await peek64(await game.pool());
      expect(onchainPool, `pool @${step} ${what}`).to.eq(pool);
      let escrow = 0n;
      for (const r of active.values()) escrow += r.stake + r.locked;
      expect(await balanceOf(ctx, ctx.gameAddr), `game balance @${step} ${what}`).to.eq(pool + escrow);
    };
    const checkPlayers = async (step: number) => {
      for (const p of players) {
        expect(await balanceOf(ctx, p.address), `balance ${p.address} @${step}`).to.eq(bal.get(p.address));
        if (err.has(p.address)) expect(await peek8(await game.lastError(p.address)), `lastError @${step}`).to.eq(err.get(p.address));
      }
    };

    for (let step = 1; step <= ACTIONS; step++) {
      const p = pick(players);
      const rid = byPlayer.get(p.address);
      const roll = rand();
      let what = "";

      if (rid === undefined || roll < 0.08) {
        if (rid !== undefined) {
          // hostile: second play while active must revert
          const e = await enc64(ctx.gameAddr, p.address, 1n);
          await expect(game.connect(p).play(e.handles[0], e.inputProof, Level.CALM, 0, false)).to.be.revertedWithCustomError(
            game,
            "RoundAlreadyActive",
          );
          what = "play-while-active(revert)";
        } else {
          const level = pick([Level.CALM, Level.CLASSIC, Level.WILD]);
          const requested = pick(stakeChoices(bal.get(p.address)!));
          const quick = rand() < 0.35;
          let tiles = 0;
          if (quick || rand() < 0.3) {
            const k = 1 + Math.floor(rand() * KMAX[level]);
            const idx = [...Array(25).keys()].sort(() => rand() - 0.5).slice(0, k);
            tiles = idx.reduce((m, i) => m | (1 << i), 0) >>> 0;
          }
          const { roundId } = await play(game, p, requested, level, tiles, quick && tiles !== 0);
          // model: transfer
          const b = bal.get(p.address)!;
          const sent = requested <= b ? requested : 0n;
          const funded = sent > 0n;
          const within = sent <= MAX_STAKE;
          const s = within ? sent : 0n;
          const net = (s * (TABLES[level][KMAX[level]] - ONE_Q16)) >> 16n;
          const covered = net <= pool;
          const ok = funded && within && covered;
          const stake = ok ? s : 0n;
          const locked = ok ? net : 0n;
          pool -= locked;
          bal.set(p.address, b - stake);
          err.set(p.address, !funded ? 1n : !within ? 2n : !covered ? 3n : 0n);
          bump(!funded ? "err1" : !within ? "err2" : !covered ? "err3" : "accepted");
          const board = await boardOf(game, roundId);
          const mr: MR = { player: p.address, level, stake, locked, alive: true, clicks: 0, opened: 0, board, lastAt: await time.latest() };
          if (tiles) {
            mr.alive = (board & tiles) === 0;
            mr.clicks = popcount(tiles);
            mr.opened = tiles;
          }
          if (quick && tiles) {
            const payout = mr.alive ? (stake * TABLES[level][mr.clicks]) >> 16n : 0n;
            pool += stake + locked - payout;
            bal.set(p.address, bal.get(p.address)! + payout);
            expect(await peek64((await game.getRound(roundId)).payout)).to.eq(payout);
            what = "quick";
          } else {
            active.set(roundId, mr);
            byPlayer.set(p.address, roundId);
            what = "play";
          }
        }
      } else {
        const r = active.get(rid)!;
        if (roll < 0.5 && r.clicks < KMAX[r.level]) {
          // reveal a random batch of unopened tiles (sometimes hostile: re-open / overflow kMax)
          if (rand() < 0.1 && r.opened) {
            await expect(game.connect(p).reveal(rid, r.opened & -r.opened)).to.be.revertedWithCustomError(game, "TileAlreadyOpened");
            what = "reveal-repeat(revert)";
          } else {
            const room = KMAX[r.level] - r.clicks;
            const k = 1 + Math.floor(rand() * Math.min(room, 4));
            const free = [...Array(25).keys()].filter((i) => !(r.opened & (1 << i))).sort(() => rand() - 0.5).slice(0, k);
            const tiles = free.reduce((m, i) => m | (1 << i), 0) >>> 0;
            await (await game.connect(p).reveal(rid, tiles)).wait();
            r.alive = r.alive && (r.board & tiles) === 0;
            r.clicks += popcount(tiles);
            r.opened |= tiles;
            r.lastAt = await time.latest();
            what = "reveal";
          }
        } else {
          const byKeeper = rand() < 0.25;
          if (byKeeper) {
            await time.increase(31 * 60);
            await (await game.connect(keeper).settle(rid)).wait();
            bump("keeperSettle");
          } else {
            await (await game.connect(p).settle(rid)).wait();
          }
          const payout = r.alive ? (r.stake * TABLES[r.level][r.clicks]) >> 16n : 0n;
          pool += r.stake + r.locked - payout;
          bal.set(p.address, bal.get(p.address)! + payout);
          active.delete(rid);
          byPlayer.delete(p.address);
          bump(r.alive ? (r.clicks ? "win" : "cancel") : "loss");
          what = byKeeper ? "settle(keeper)" : "settle";
        }
      }

      // occasional owner action
      if (rand() < 0.03) {
        const w = pick([cUSDT(10), pool, pool + 1n, cUSDT(1_000_000)]);
        const e = await enc64(ctx.gameAddr, owner.address, w);
        await (await game.connect(owner).withdrawPool(e.handles[0], e.inputProof)).wait();
        if (w <= pool) pool -= w;
        bump("withdraw");
      }
      if (rand() < 0.03) {
        await giveCUSDT(ctx, owner, cUSDT(500));
        const e = await enc64(ctx.gameAddr, owner.address, cUSDT(500));
        await (await game.connect(owner).fundPool(e.handles[0], e.inputProof)).wait();
        pool += cUSDT(500);
        bump("fund");
      }

      bump(what);
      await checkCore(step, what);
      if (step % 25 === 0) await checkPlayers(step);
    }
    await checkPlayers(ACTIONS);
    console.log("      fuzz action mix:", JSON.stringify(counts));
    // the fuzz must actually exercise every branch of the money path
    for (const k of ["accepted", "err1", "err2", "win", "loss", "quick", "reveal", "settle"]) {
      expect(counts[k] ?? 0, `branch ${k} exercised`).to.be.greaterThan(0);
    }
  });
});
