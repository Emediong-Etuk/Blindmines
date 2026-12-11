import { expect } from "chai";
import { fhevm } from "hardhat";

import {
  Ctx,
  KMAX,
  approveGame,
  giveCUSDT,
  Level,
  MAX_STAKE,
  balanceOf,
  boardOf,
  cUSDT,
  deployFixture,
  enc64,
  payoutFor,
  peek64,
  pickTiles,
  play,
} from "./helpers";

/**
 * The control contract must be *genuinely* exploitable, otherwise the Exploit Lab proves nothing.
 * Each test runs the same scenario against NaiveMines (exploited) and BlindMines (safe).
 */
describe("NaiveMines (INTENTIONALLY VULNERABLE control) vs BlindMines", function () {
  let ctx: Ctx;

  beforeEach(async function () {
    if (!fhevm.isMock) this.skip();
    ctx = await deployFixture({ naivePool: cUSDT(2_000) });
  });

  async function winOnce(g: Ctx["game"] | Ctx["naive"], who: Ctx["attacker"], stake: bigint, k: number) {
    const { roundId } = await play(g, who, stake, Level.WILD);
    const board = await boardOf(g, roundId);
    const safe = pickTiles(board, k, false);
    if (safe < 0) return { roundId, skipped: true };
    await (await g.connect(who).reveal(roundId, safe)).wait();
    await (await g.connect(who).settle(roundId)).wait();
    return { roundId, skipped: false };
  }

  it("free bet: a 0.000001 cUSDT wallet wins real money from Naive, exactly 0 from Blind", async function () {
    const { attacker } = ctx;
    expect(await balanceOf(ctx, attacker.address)).to.eq(1n);

    // Naive: 100 cUSDT requested, 1 safe tile on WILD → promised 198.0 cUSDT, actually paid.
    const n = await winOnce(ctx.naive, attacker, MAX_STAKE, 1);
    if (n.skipped) this.skip();
    const afterNaive = await balanceOf(ctx, attacker.address);
    expect(afterNaive).to.eq(1n + payoutFor(MAX_STAKE, Level.WILD, 1));
    expect(afterNaive - 1n > 0n).to.eq(true);

    // Blind: same attack from a fresh 1-unit wallet → 0.
    const fresh = ctx.others[2];
    await giveCUSDT(ctx, fresh, 1n);
    await approveGame(ctx, fresh, ctx.gameAddr);
    const b = await winOnce(ctx.game, fresh, MAX_STAKE, 1);
    if (b.skipped) this.skip();
    expect(await balanceOf(ctx, fresh.address)).to.eq(1n);
  });

  it("free bet: losing costs the attacker nothing on Naive (stake recorded, never pulled)", async function () {
    const { attacker, naive } = ctx;
    const { roundId } = await play(naive, attacker, MAX_STAKE, Level.WILD);
    const board = await boardOf(naive, roundId);
    const mine = pickTiles(board, 1, true);
    if (mine < 0) this.skip();
    await (await naive.connect(attacker).reveal(roundId, mine)).wait();
    await (await naive.connect(attacker).settle(roundId)).wait();
    expect(await peek64((await naive.getRound(roundId)).stake)).to.eq(MAX_STAKE); // fiction
    expect(await balanceOf(ctx, attacker.address)).to.eq(1n);
  });

  it("phantom payout: once Naive's pool is drained, a legit winner is 'paid' 0", async function () {
    const { owner, alice, naive } = ctx;
    // Drain: the owner pulls the whole real balance (naive withdraw has no cap).
    const real = await balanceOf(ctx, ctx.naiveAddr);
    const e = await enc64(ctx.naiveAddr, owner.address, real);
    await (await naive.connect(owner).withdrawPool(e.handles[0], e.inputProof)).wait();
    expect(await balanceOf(ctx, ctx.naiveAddr)).to.eq(0n);

    const stake = cUSDT(10);
    const before = await balanceOf(ctx, alice.address);
    const { roundId, skipped } = await winOnce(naive, alice, stake, KMAX[Level.WILD]);
    if (skipped) this.skip();
    const r = await naive.getRound(roundId);
    expect(await fhevm.debugger.decryptEbool(r.alive)).to.eq(true); // round shows as won
    expect(await peek64(r.payout)).to.eq(payoutFor(stake, Level.WILD, KMAX[Level.WILD])); // promised 633.6
    expect(await balanceOf(ctx, alice.address)).to.eq(before - stake); // paid 0, stake lost
  });

  it("phantom payout is impossible on Blind: the same win is reserved up front and paid in full", async function () {
    const c = await deployFixture({ blindPool: cUSDT(700) }); // covers exactly one 10-cUSDT WILD max win
    const stake = cUSDT(10);
    const before = await balanceOf(c, c.alice.address);
    const { roundId, skipped } = await winOnce(c.game, c.alice, stake, KMAX[Level.WILD]);
    if (skipped) this.skip();
    const expected = payoutFor(stake, Level.WILD, KMAX[Level.WILD]);
    expect(await peek64((await c.game.getRound(roundId)).payout)).to.eq(expected);
    expect(await balanceOf(c, c.alice.address)).to.eq(before - stake + expected);
    // a second such bet is now uncovered → refunded, not phantom-paid
    const second = await play(c.game, c.bob, stake, Level.WILD);
    expect(await peek64((await c.game.getRound(second.roundId)).stake)).to.eq(0n);
  });

  it("silent overflow: Naive's unclamped stake × multiplier wraps (Blind clamps: see money tests)", async function () {
    const { attacker, naive } = ctx;
    const huge = 2n ** 63n;
    const { roundId } = await play(naive, attacker, huge, Level.WILD, 0b1, false);
    await (await naive.connect(attacker).settle(roundId)).wait();
    const r = await naive.getRound(roundId);
    const alive = await fhevm.debugger.decryptEbool(r.alive);
    const m = (await naive.multQ16(Level.WILD, 1)) as bigint;
    const wrapped = ((huge * m) % 2n ** 64n) >> 16n;
    expect(await peek64(r.payout)).to.eq(alive ? wrapped : 0n);
    expect(wrapped).to.not.eq((huge * m) >> 16n);
  });
});
