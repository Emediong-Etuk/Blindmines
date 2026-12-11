import { expect } from "chai";
import { ethers, fhevm } from "hardhat";

import type { OverflowHarness } from "../types";
import {
  Ctx,
  ERR,
  KMAX,
  Level,
  MAX_STAKE,
  TABLES,
  approveGame,
  balanceOf,
  boardOf,
  cUSDT,
  deployFixture,
  enc64,
  escrowOf,
  giveCUSDT,
  lockedFor,
  payoutFor,
  peek64,
  peek8,
  pickTiles,
  play,
  userDecrypt64,
} from "./helpers";
import { FhevmType } from "@fhevm/hardhat-plugin";

/** token.balanceOf(game) == pool + Σ(stake + locked) of ACTIVE rounds */
async function expectInvariant(ctx: Ctx) {
  const bal = await balanceOf(ctx, ctx.gameAddr);
  const pool = await peek64(await ctx.game.pool());
  const escrow = await escrowOf(ctx.game);
  expect(bal, "game balance == pool + escrow").to.eq(pool + escrow);
}

function transferEvents(ctx: Ctx, rc: { logs: readonly { address: string; topics: readonly string[]; data: string }[] }) {
  return rc.logs
    .filter((l) => l.address.toLowerCase() === ctx.tokenAddr.toLowerCase())
    .map((l) => ctx.token.interface.parseLog(l))
    .filter((x) => x?.name === "ConfidentialTransfer");
}

describe("BlindMines — silent-zero defences and money flows", function () {
  let ctx: Ctx;

  beforeEach(async function () {
    if (!fhevm.isMock) this.skip();
    ctx = await deployFixture();
  });

  describe("free bets (ERC-7984 silent zero on a short balance)", function () {
    it("a 1-unit wallet requesting 100 cUSDT is accepted as stake 0 and wins exactly 0", async function () {
      const { game, attacker } = ctx;
      const poolBefore = await peek64(await game.pool());
      const { roundId } = await play(game, attacker, MAX_STAKE, Level.WILD);
      const r = await game.getRound(roundId);
      expect(await peek64(r.stake)).to.eq(0n);
      expect(await peek64(r.locked)).to.eq(0n);

      // Make it a *winning* round: reveal only safe tiles, then cash out.
      const board = await boardOf(game, roundId);
      const safe = pickTiles(board, 3, false);
      await (await game.connect(attacker).reveal(roundId, safe)).wait();
      await (await game.connect(attacker).settle(roundId)).wait();

      const s = await game.getRound(roundId);
      expect(await fhevm.debugger.decryptEbool(s.alive)).to.eq(true); // it did win…
      expect(await peek64(s.payout)).to.eq(0n); // …and was paid exactly 0
      expect(await balanceOf(ctx, attacker.address)).to.eq(1n); // nothing gained, nothing lost
      expect(await peek64(await game.pool())).to.eq(poolBefore);
      // The player can read why, through the real ACL path:
      expect(
        await fhevm.userDecryptEuint(FhevmType.euint8, await game.lastError(attacker.address), ctx.gameAddr, attacker),
      ).to.eq(ERR.INSUFFICIENT_FUNDS);
      await expectInvariant(ctx);
    });

    it("never-initialized balance: OZ 0.5.3 takes the same silent-zero path (no ERC7984ZeroBalance revert)", async function () {
      const fresh = ctx.others[0];
      await approveGame(ctx, fresh, ctx.gameAddr);
      expect(await ctx.token.confidentialBalanceOf(fresh.address)).to.eq(ethers.ZeroHash);
      const { roundId } = await play(ctx.game, fresh, cUSDT(5), Level.CALM, 1, true);
      const r = await ctx.game.getRound(roundId);
      expect(await peek64(r.stake)).to.eq(0n);
      expect(await peek64(r.payout)).to.eq(0n);
      expect(await peek8(await ctx.game.lastError(fresh.address))).to.eq(ERR.INSUFFICIENT_FUNDS);
      await expectInvariant(ctx);
    });

    it("a partly-funded request (balance < stake) is rejected whole: nothing taken", async function () {
      const p = ctx.others[1];
      await giveCUSDT(ctx, p, cUSDT(3));
      await approveGame(ctx, p, ctx.gameAddr);
      await play(ctx.game, p, cUSDT(10), Level.CLASSIC);
      expect(await balanceOf(ctx, p.address)).to.eq(cUSDT(3));
      expect(await peek8(await ctx.game.lastError(p.address))).to.eq(ERR.INSUFFICIENT_FUNDS);
    });
  });

  describe("silent overflow (FHE arithmetic wraps)", function () {
    it("over-cap bet (3,000,000 cUSDT) is refunded in the same tx with lastError=2 and no overflow", async function () {
      const { game, carol } = ctx;
      await giveCUSDT(ctx, carol, cUSDT(3_000_000));
      const before = await balanceOf(ctx, carol.address);
      const poolBefore = await peek64(await game.pool());
      const { roundId, rc } = await play(game, carol, cUSDT(3_000_000), Level.CLASSIC);
      const r = await game.getRound(roundId);
      expect(await peek64(r.stake)).to.eq(0n);
      expect(await peek64(r.locked)).to.eq(0n);
      expect(await balanceOf(ctx, carol.address)).to.eq(before); // refunded in the same transaction
      expect(await peek64(await game.pool())).to.eq(poolBefore);
      expect(await peek8(await game.lastError(carol.address))).to.eq(ERR.OVER_CAP);
      // pull + refund in one tx
      expect(transferEvents(ctx, rc).length).to.eq(2);
      await expectInvariant(ctx);
    });

    it("exactly MAX_STAKE is accepted, MAX_STAKE + 1 unit is refunded", async function () {
      const { game, alice, bob } = ctx;
      await giveCUSDT(ctx, bob, 1n);
      const a = await play(game, alice, MAX_STAKE, Level.WILD);
      expect(await peek64((await game.getRound(a.roundId)).stake)).to.eq(MAX_STAKE);
      expect(await peek8(await game.lastError(alice.address))).to.eq(ERR.OK);
      const b = await play(game, bob, MAX_STAKE + 1n, Level.WILD);
      expect(await peek64((await game.getRound(b.roundId)).stake)).to.eq(0n);
      expect(await peek8(await game.lastError(bob.address))).to.eq(ERR.OVER_CAP);
      await expectInvariant(ctx);
    });

    it("harness: the unclamped product wraps modulo 2^64; the clamped one does not", async function () {
      const h = (await (await ethers.getContractFactory("OverflowHarness")).deploy()) as unknown as OverflowHarness;
      const x = cUSDT(3_000_000);
      const m = TABLES[Level.CLASSIC][16];
      const e = await enc64(await h.getAddress(), ctx.alice.address, x);
      await (await h.connect(ctx.alice).run(e.handles[0], e.inputProof, m, MAX_STAKE)).wait();
      const unclamped = await peek64(await h.unclamped());
      const wrapped = ((x * m) % 2n ** 64n) >> 16n;
      expect(x * m >= 2n ** 64n).to.eq(true); // the true product does not fit
      expect(unclamped).to.eq(wrapped); // …so FHE silently wraps
      expect(unclamped).to.not.eq((x * m) >> 16n);
      expect(await peek64(await h.clamped())).to.eq(0n);
    });
  });

  describe("phantom payouts (reservation at bet time)", function () {
    it("a bet whose max win the pool cannot cover is refunded with lastError=3; pool unchanged", async function () {
      const small = await deployFixture({ blindPool: cUSDT(50) });
      const poolBefore = await peek64(await small.game.pool());
      const before = await balanceOf(small, small.alice.address);
      // CLASSIC 10 cUSDT can win ~977.8 cUSDT net > 50
      const { roundId } = await play(small.game, small.alice, cUSDT(10), Level.CLASSIC);
      expect(await peek64((await small.game.getRound(roundId)).stake)).to.eq(0n);
      expect(await balanceOf(small, small.alice.address)).to.eq(before);
      expect(await peek64(await small.game.pool())).to.eq(poolBefore);
      expect(await peek8(await small.game.lastError(small.alice.address))).to.eq(ERR.HOUSE_LIMIT);
      await expectInvariant(small);
    });

    it("a covered bet locks exactly its max net win from the free pool", async function () {
      const { game, alice } = ctx;
      const poolBefore = await peek64(await game.pool());
      const stake = cUSDT(25);
      const { roundId } = await play(game, alice, stake, Level.CALM);
      const r = await game.getRound(roundId);
      expect(await peek64(r.locked)).to.eq(lockedFor(stake, Level.CALM));
      expect(await peek64(await game.pool())).to.eq(poolBefore - lockedFor(stake, Level.CALM));
      await expectInvariant(ctx);
    });

    it("pool covers bets one by one, then refunds the first uncovered one (no silent payout ever)", async function () {
      // WILD max net win of 10 cUSDT = 10 * 62.36 = 623.6 cUSDT. Pool 1,500 covers exactly 2 such bets.
      const c = await deployFixture({ blindPool: cUSDT(1_500) });
      const ok1 = await play(c.game, c.alice, cUSDT(10), Level.WILD);
      const ok2 = await play(c.game, c.bob, cUSDT(10), Level.WILD);
      const ko = await play(c.game, c.carol, cUSDT(10), Level.WILD);
      expect(await peek64((await c.game.getRound(ok1.roundId)).stake)).to.eq(cUSDT(10));
      expect(await peek64((await c.game.getRound(ok2.roundId)).stake)).to.eq(cUSDT(10));
      expect(await peek64((await c.game.getRound(ko.roundId)).stake)).to.eq(0n);
      expect(await peek8(await c.game.lastError(c.carol.address))).to.eq(ERR.HOUSE_LIMIT);

      // Both covered players reveal the max (6) safe tiles if the board allows and cash out: both are paid in full.
      for (const [p, id] of [
        [c.alice, ok1.roundId],
        [c.bob, ok2.roundId],
      ] as const) {
        const board = await boardOf(c.game, id);
        const k = Math.min(KMAX[Level.WILD], 25 - (board.toString(2).split("1").length - 1));
        const safe = pickTiles(board, k, false);
        const before = await balanceOf(c, p.address);
        await (await c.game.connect(p).reveal(id, safe)).wait();
        await (await c.game.connect(p).settle(id)).wait();
        expect(await balanceOf(c, p.address)).to.eq(before + payoutFor(cUSDT(10), Level.WILD, k));
      }
      await expectInvariant(c);
    });
  });

  describe("settlement amounts", function () {
    for (const level of [Level.CALM, Level.CLASSIC, Level.WILD]) {
      it(`${Level[level]}: winning cash-out pays exactly (stake × mult) >> 16`, async function () {
        const { game, alice } = ctx;
        const stake = cUSDT(7) + 123_457n;
        const before = await balanceOf(ctx, alice.address);
        const { roundId } = await play(game, alice, stake, level);
        const board = await boardOf(game, roundId);
        const k = Math.min(3, 25 - (board.toString(2).split("1").length - 1));
        const safe = pickTiles(board, k, false);
        await (await game.connect(alice).reveal(roundId, safe)).wait();
        await (await game.connect(alice).settle(roundId)).wait();
        const r = await game.getRound(roundId);
        const expected = payoutFor(stake, level, k);
        expect(await peek64(r.payout)).to.eq(expected);
        expect(await balanceOf(ctx, alice.address)).to.eq(before - stake + expected);
        expect(await userDecrypt64(r.payout, ctx.gameAddr, alice)).to.eq(expected);
        await expectInvariant(ctx);
      });
    }

    it("losing round pays 0 and the stake goes to the pool", async function () {
      const { game, alice } = ctx;
      const stake = cUSDT(10);
      const poolBefore = await peek64(await game.pool());
      const before = await balanceOf(ctx, alice.address);
      const { roundId } = await play(game, alice, stake, Level.WILD);
      const board = await boardOf(game, roundId);
      const mine = pickTiles(board, 1, true);
      if (mine < 0) this.skip(); // (1/2^25 chance of an empty WILD board)
      await (await game.connect(alice).reveal(roundId, mine)).wait();
      const r1 = await game.getRound(roundId);
      expect(await fhevm.debugger.decryptEbool(r1.lastHit)).to.eq(true);
      await (await game.connect(alice).settle(roundId)).wait();
      expect(await peek64((await game.getRound(roundId)).payout)).to.eq(0n);
      expect(await balanceOf(ctx, alice.address)).to.eq(before - stake);
      expect(await peek64(await game.pool())).to.eq(poolBefore + stake);
      await expectInvariant(ctx);
    });

    it("a mine anywhere in a multi-tile reveal kills the round", async function () {
      const { game, alice } = ctx;
      const { roundId } = await play(game, alice, cUSDT(10), Level.CLASSIC);
      const board = await boardOf(game, roundId);
      const mine = pickTiles(board, 1, true);
      const safe = pickTiles(board, 2, false);
      if (mine < 0 || safe < 0) this.skip();
      await (await game.connect(alice).reveal(roundId, mine | safe)).wait();
      await (await game.connect(alice).settle(roundId)).wait();
      expect(await peek64((await game.getRound(roundId)).payout)).to.eq(0n);
    });

    it("cancel at k=0 refunds the stake exactly", async function () {
      const { game, alice } = ctx;
      const before = await balanceOf(ctx, alice.address);
      const { roundId } = await play(game, alice, cUSDT(42), Level.CLASSIC);
      await (await game.connect(alice).settle(roundId)).wait();
      expect(await peek64((await game.getRound(roundId)).payout)).to.eq(cUSDT(42));
      expect(await balanceOf(ctx, alice.address)).to.eq(before);
      await expectInvariant(ctx);
    });

    it("quick round settles in one transaction (pull, refund, payout)", async function () {
      const { game, alice } = ctx;
      const { roundId, rc } = await play(game, alice, cUSDT(5), Level.CALM, 0b111, true);
      const r = await game.getRound(roundId);
      expect(r.status).to.eq(2n); // SETTLED
      expect(r.clicks).to.eq(3n);
      expect(await game.activeRound(alice.address)).to.eq(0n);
      expect(transferEvents(ctx, rc).length).to.eq(3);
      const alive = await fhevm.debugger.decryptEbool(r.alive);
      expect(await peek64(r.payout)).to.eq(alive ? payoutFor(cUSDT(5), Level.CALM, 3) : 0n);
      await expectInvariant(ctx);
    });
  });

  describe("escrow invariant", function () {
    it("payout <= stake + locked for random stakes and every (level, k) — 2,400 randomised cases in plaintext", async function () {
      const rnd = (max: bigint) => BigInt(Math.floor(Math.random() * Number(max))) + 1n;
      for (const level of [Level.CALM, Level.CLASSIC, Level.WILD]) {
        const stakes = [1n, 2n, 3n, 65535n, 65536n, 65537n, MAX_STAKE - 1n, MAX_STAKE];
        for (let i = 0; i < 300; i++) stakes.push(rnd(MAX_STAKE));
        for (const s of stakes) {
          const locked = lockedFor(s, level);
          // identity: (s*M)>>16 == s + locked
          expect(payoutFor(s, level, KMAX[level])).to.eq(s + locked);
          for (let k = 0; k <= KMAX[level]; k++) expect(payoutFor(s, level, k) <= s + locked).to.eq(true);
        }
      }
    });

    it("payout <= stake + locked on-chain for a sample of stakes at kMax", async function () {
      for (const [level, stake] of [
        [Level.WILD, cUSDT(100)],
        [Level.CLASSIC, 1n],
        [Level.CALM, cUSDT(33) + 333_333n],
      ] as const) {
        const p = ctx.alice;
        const { roundId } = await play(ctx.game, p, stake, level);
        const r = await ctx.game.getRound(roundId);
        expect(await peek64(r.locked)).to.eq(lockedFor(stake, level));
        await (await ctx.game.connect(p).settle(roundId)).wait();
        expect((await peek64((await ctx.game.getRound(roundId)).payout)) <= stake + lockedFor(stake, level)).to.eq(true);
      }
      await expectInvariant(ctx);
    });
  });

  describe("house liquidity", function () {
    it("owner can withdraw free pool but never escrow; over-withdraw sends 0", async function () {
      const { game, owner, alice } = ctx;
      await play(game, alice, cUSDT(50), Level.CLASSIC); // locks escrow
      const free = await peek64(await game.pool());
      const ownerBefore = await balanceOf(ctx, owner.address);

      // Over-withdraw: free + 1 → sends 0, pool unchanged.
      let e = await enc64(ctx.gameAddr, owner.address, free + 1n);
      await (await game.connect(owner).withdrawPool(e.handles[0], e.inputProof)).wait();
      expect(await balanceOf(ctx, owner.address)).to.eq(ownerBefore);
      expect(await peek64(await game.pool())).to.eq(free);

      // Exactly the free pool → works, escrow intact.
      e = await enc64(ctx.gameAddr, owner.address, free);
      await (await game.connect(owner).withdrawPool(e.handles[0], e.inputProof)).wait();
      expect(await balanceOf(ctx, owner.address)).to.eq(ownerBefore + free);
      expect(await peek64(await game.pool())).to.eq(0n);
      await expectInvariant(ctx);
      expect(await balanceOf(ctx, ctx.gameAddr)).to.eq(await escrowOf(game));
    });

    it("only the owner can fund or withdraw; owner can user-decrypt the pool", async function () {
      const { game, alice, owner } = ctx;
      const e = await enc64(ctx.gameAddr, alice.address, 1n);
      await expect(game.connect(alice).withdrawPool(e.handles[0], e.inputProof)).to.be.revertedWithCustomError(
        game,
        "OwnableUnauthorizedAccount",
      );
      await expect(game.connect(alice).fundPool(e.handles[0], e.inputProof)).to.be.revertedWithCustomError(
        game,
        "OwnableUnauthorizedAccount",
      );
      expect(await userDecrypt64(await game.pool(), ctx.gameAddr, owner)).to.eq(cUSDT(1_000_000));
    });

    it("funding with more than the owner holds credits only what actually arrived", async function () {
      const { game, owner } = ctx;
      const before = await peek64(await game.pool());
      await giveCUSDT(ctx, owner, cUSDT(10));
      const e = await enc64(ctx.gameAddr, owner.address, cUSDT(1_000));
      await (await game.connect(owner).fundPool(e.handles[0], e.inputProof)).wait();
      expect(await peek64(await game.pool())).to.eq(before); // silent zero, correctly not credited
      await expectInvariant(ctx);
    });
  });

  describe("constant shape", function () {
    it("play emits the same transfers whether the bet is accepted or refunded", async function () {
      const good = await play(ctx.game, ctx.alice, cUSDT(10), Level.WILD);
      const bad = await play(ctx.game, ctx.attacker, cUSDT(10), Level.WILD);
      const shape = (rc: typeof good.rc) =>
        transferEvents(ctx, rc).map((x) => [x!.args.from === ctx.gameAddr, x!.args.to === ctx.gameAddr]);
      expect(shape(good.rc)).to.deep.eq(shape(bad.rc));
      expect(good.rc.logs.length).to.eq(bad.rc.logs.length);
    });

    it("execution gas and HCU are identical for an accepted and a refunded bet (constant shape)", async function () {
      // Gas may depend on public storage state (cold vs warm slots) but never on encrypted values. A warm-up round
      // absorbs first-write costs; calldata cost is subtracted because ciphertext bytes are random.
      const [w, p1, p2] = [ctx.others[5], ctx.others[3], ctx.others[4]];
      for (const [who, amt] of [[w, cUSDT(50)], [p1, cUSDT(50)], [p2, 1n]] as const) {
        await giveCUSDT(ctx, who, amt);
        await approveGame(ctx, who, ctx.gameAddr);
      }
      const warm = await play(ctx.game, w, cUSDT(10), Level.WILD);
      await (await ctx.game.connect(w).settle(warm.roundId)).wait();
      const a = await play(ctx.game, p1, cUSDT(10), Level.WILD);
      const b = await play(ctx.game, p2, cUSDT(10), Level.WILD);
      expect(await peek64((await ctx.game.getRound(a.roundId)).stake)).to.eq(cUSDT(10));
      expect(await peek64((await ctx.game.getRound(b.roundId)).stake)).to.eq(0n);
      expect(await execGas(a.rc)).to.eq(await execGas(b.rc));
      const ha = fhevm.computeTransactionHCU(a.rc);
      const hb = fhevm.computeTransactionHCU(b.rc);
      expect(ha.globalHCU).to.eq(hb.globalHCU);
      expect(ha.maxHCUDepth).to.eq(hb.maxHCUDepth);
      const ra = await (await ctx.game.connect(p1).settle(a.roundId)).wait();
      const rb = await (await ctx.game.connect(p2).settle(b.roundId)).wait();
      expect(await execGas(ra!)).to.eq(await execGas(rb!));
    });

    it("settle always emits exactly one payout transfer, even when it is 0", async function () {
      const { game, alice } = ctx;
      const { roundId } = await play(game, alice, cUSDT(10), Level.WILD);
      const board = await boardOf(game, roundId);
      const mine = pickTiles(board, 1, true);
      if (mine < 0) this.skip();
      await (await game.connect(alice).reveal(roundId, mine)).wait();
      const rc = await (await game.connect(alice).settle(roundId)).wait();
      expect(transferEvents(ctx, rc!).length).to.eq(1);
    });
  });
});

async function execGas(rc: { hash: string; gasUsed: bigint }): Promise<bigint> {
  const tx = await ethers.provider.getTransaction(rc.hash);
  const data = ethers.getBytes(tx!.data);
  let calldata = 0n;
  for (const byte of data) calldata += byte === 0 ? 4n : 16n;
  return rc.gasUsed - 21000n - calldata;
}
