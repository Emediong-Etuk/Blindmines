import { FhevmType } from "@fhevm/hardhat-plugin";
import { expect } from "chai";
import { ethers, fhevm } from "hardhat";

import type { BoardHarness } from "../types";
import { Level, WORDS } from "./helpers";

/**
 * MOCK RANDOMNESS — this exercises our board construction (AND of n words, masked to 25 bits) on top of the
 * Hardhat FHEVM mock's PRNG, not the production coprocessor's CSPRNG. Real Sepolia boards are checked by
 * `pnpm stats` against the attested boards.
 *
 * Per level: BOARDS boards (default 10,000).
 *  - every tile's mine frequency is within 4.5σ of p (family-wise over 25 tiles)
 *  - overall mine rate within 4σ of p
 *  - chi-square goodness of fit of per-tile counts (24 dof) below the 0.999 quantile (51.18)
 *  - adjacent-tile correlation |r| < 4.5/sqrt(N)
 *  - no bit outside the 25-bit mask is ever set
 */
describe("Randomness (MOCK) — board bit statistics", function () {
  const BOARDS = Number(process.env.RAND_BOARDS ?? 10_000);
  const PER_TX = 80;
  const report: Record<string, unknown> = {};

  after(function () {
    if (Object.keys(report).length) console.log("      randomness report:", JSON.stringify(report));
  });

  for (const level of [Level.CALM, Level.CLASSIC, Level.WILD]) {
    it(`${Level[level]}: ${BOARDS} boards — per-tile rate, chi-square, adjacent correlation`, async function () {
      if (!fhevm.isMock) this.skip();
      this.timeout(3_600_000);
      const h = (await (await ethers.getContractFactory("BoardHarness")).deploy()) as unknown as BoardHarness;
      const words = WORDS[level];
      const p = 1 / 2 ** words;

      for (let made = 0; made < BOARDS; made += PER_TX) {
        const n = Math.min(PER_TX, BOARDS - made);
        await (await h.generate(words, n)).wait();
      }
      expect(await h.boardsLength()).to.eq(BigInt(BOARDS));

      const counts = new Array(25).fill(0);
      const pair = new Array(24).fill(0); // both i and i+1 set
      let total = 0;
      for (let i = 0; i < BOARDS; i++) {
        const b = Number(await fhevm.debugger.decryptEuint(FhevmType.euint32, await h.boards(i)));
        expect(b & ~0x1ffffff).to.eq(0);
        for (let t = 0; t < 25; t++) {
          if ((b >> t) & 1) {
            counts[t]++;
            total++;
            if (t < 24 && (b >> (t + 1)) & 1) pair[t]++;
          }
        }
      }

      const N = BOARDS;
      const sd = Math.sqrt((p * (1 - p)) / N);
      const rates = counts.map((c) => c / N);
      const maxZ = Math.max(...rates.map((r) => Math.abs(r - p) / sd));
      const overall = total / (25 * N);
      const overallZ = Math.abs(overall - p) / Math.sqrt((p * (1 - p)) / (25 * N));
      const expected = N * p;
      const chi2 = counts.reduce((s, c) => s + (c - expected) ** 2 / expected, 0);
      const corr = pair.map((both, t) => {
        const pa = counts[t] / N;
        const pb = counts[t + 1] / N;
        const v = pa * (1 - pa) * pb * (1 - pb);
        // A tile with no mines (or all mines) in a small sample has zero variance: correlation is undefined, skip it.
        return v === 0 ? NaN : (both / N - pa * pb) / Math.sqrt(v);
      });
      const defined = corr.filter((c) => !Number.isNaN(c));
      expect(defined.length).to.be.greaterThan(N >= 1000 ? 23 : 0);
      const maxCorr = Math.max(...defined.map(Math.abs));

      report[Level[level]] = {
        boards: N,
        p,
        observed: Number(overall.toFixed(5)),
        overallZ: Number(overallZ.toFixed(2)),
        maxTileZ: Number(maxZ.toFixed(2)),
        chi2_24dof: Number(chi2.toFixed(2)),
        maxAdjacentCorr: Number(maxCorr.toFixed(4)),
      };

      expect(maxZ).to.be.lessThan(4.5);
      expect(overallZ).to.be.lessThan(4);
      expect(chi2).to.be.lessThan(51.18);
      expect(maxCorr).to.be.lessThan(4.5 / Math.sqrt(N));
    });
  }
});
