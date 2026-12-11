import { expect } from "chai";
import { ethers } from "hardhat";

import type { BlindMines, MinesMathHarness } from "../types";
import { KMAX, Level, ONE_Q16, RATIO, TABLES, WORDS, popcount } from "./helpers";

describe("MinesMath — odds, multipliers, bitmasks", function () {
  let math: MinesMathHarness;
  let game: BlindMines;

  before(async function () {
    math = (await (await ethers.getContractFactory("MinesMathHarness")).deploy()) as unknown as MinesMathHarness;
    const [owner] = await ethers.getSigners();
    // levelInfo / multQ16 are pure: any token address works.
    game = (await (
      await ethers.getContractFactory("BlindMines")
    ).deploy(owner.address, owner.address)) as unknown as BlindMines;
  });

  for (const level of [Level.CALM, Level.CLASSIC, Level.WILD]) {
    const name = Level[level];

    it(`${name}: multQ16 matches the published table exactly for every k`, async function () {
      const table = TABLES[level];
      expect(table.length).to.eq(KMAX[level] + 1);
      for (let k = 0; k < table.length; k++) {
        expect(await game.multQ16(level, k), `k=${k}`).to.eq(table[k]);
        expect(await math.multQ16(level, k)).to.eq(table[k]);
      }
    });

    it(`${name}: formula floor(99*2^16*n^k / (100*d^k)) reproduces the table`, async function () {
      const [n, d] = RATIO[level];
      for (let k = 1; k <= KMAX[level]; k++) {
        const v = (99n * ONE_Q16 * n ** BigInt(k)) / (100n * d ** BigInt(k));
        expect(v).to.eq(TABLES[level][k]);
      }
    });

    it(`${name}: RTP <= 99.00% for every k (exact rational check)`, async function () {
      const [n, d] = RATIO[level];
      for (let k = 0; k <= KMAX[level]; k++) {
        // RTP = mult/2^16 * (d/n)^k <= 99/100  <=>  100 * mult * d^k <= 99 * 2^16 * n^k   (k >= 1)
        const mult = TABLES[level][k];
        const kk = BigInt(k);
        if (k === 0) {
          expect(mult).to.eq(ONE_Q16); // cancel before any reveal = full refund
          continue;
        }
        expect(100n * mult * d ** kk <= 99n * ONE_Q16 * n ** kk, `k=${k}`).to.eq(true);
      }
    });

    it(`${name}: levelInfo and kMax enforcement`, async function () {
      const info = await game.levelInfo(level);
      expect(info.n).to.eq(RATIO[level][0]);
      expect(info.d).to.eq(RATIO[level][1]);
      expect(info.kMax).to.eq(KMAX[level]);
      expect(info.maxMult).to.eq(TABLES[level][KMAX[level]]);
      expect(info.words).to.eq(WORDS[level]);
      // safe-step ratio n/d must equal 1/(1-p) with p = 1/2^words
      const p2 = 2n ** BigInt(WORDS[level]);
      expect(info.n * (p2 - 1n)).to.eq(info.d * p2);
      await expect(game.multQ16(level, KMAX[level] + 1)).to.be.revertedWith("k > kMax");
    });
  }

  it("rejects an invalid level index in the library", async function () {
    await expect(math.params(3)).to.be.revertedWithCustomError(math, "InvalidLevel");
  });

  it("popcount matches a reference implementation", async function () {
    const samples = [0, 1, 2, 3, 0x1ffffff, 0xffffffff, 0x80000000, 0x55555555, 0x12345678, 0xdeadbeef];
    for (let i = 0; i < 40; i++) samples.push(Math.floor(Math.random() * 2 ** 32));
    for (const s of samples) expect(await math.popcount(s)).to.eq(popcount(s));
  });

  it("max liability fits comfortably in uint64 after the 100 cUSDT clamp", async function () {
    for (const level of [Level.CALM, Level.CLASSIC, Level.WILD]) {
      const max = TABLES[level][KMAX[level]];
      expect(100n * 10n ** 6n * max < 2n ** 64n).to.eq(true);
    }
  });
});
