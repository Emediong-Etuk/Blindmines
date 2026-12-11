import { describe, expect, it } from "vitest";
import { LEVELS, Level, formatCUSDT, lockedFor, maskOf, multQ16, parseCUSDT, payoutFor, popcount, survival, tilesOf } from "../src";

const levels = [Level.CALM, Level.CLASSIC, Level.WILD];

describe("math mirror of MinesMath.sol", () => {
  it("multQ16 is 1.0× at k=0 and floor(99·2^16·n^k / (100·d^k)) after", () => {
    for (const l of levels) {
      const { n, d, kMax } = LEVELS[l];
      expect(multQ16(l, 0)).toBe(65536n);
      for (let k = 1; k <= kMax; k++) expect(multQ16(l, k)).toBe((99n * 65536n * n ** BigInt(k)) / (100n * d ** BigInt(k)));
    }
  });
  it("RTP ≤ 99% at every k and multipliers strictly increase", () => {
    for (const l of levels)
      for (let k = 1; k <= LEVELS[l].kMax; k++) {
        expect((Number(multQ16(l, k)) / 65536) * survival(l, k)).toBeLessThanOrEqual(0.99 + 1e-12);
        expect(multQ16(l, k)).toBeGreaterThan(multQ16(l, k - 1));
      }
  });
  it("kMax beyond the table throws", () => {
    expect(() => multQ16(Level.WILD, LEVELS[Level.WILD].kMax + 1)).toThrow();
  });
  it("payout ≤ stake + locked for every stake shape and k (escrow invariant)", () => {
    const stakes = [1n, 7n, 999_999n, 1_000_000n, 31_415_926n, 100_000_000n];
    for (const l of levels)
      for (const s of stakes)
        for (let k = 0; k <= LEVELS[l].kMax; k++) expect(payoutFor(s, l, k)).toBeLessThanOrEqual(s + lockedFor(s, l));
  });
  it("bitmask helpers", () => {
    expect(popcount(0x1ffffff)).toBe(25);
    expect(popcount(0)).toBe(0);
    expect(maskOf([0, 4, 24])).toBe(1 | 16 | (1 << 24));
    expect(tilesOf(maskOf([3, 7, 11]))).toEqual([3, 7, 11]);
  });
  it("cUSDT formatting and parsing (6 decimals)", () => {
    expect(formatCUSDT(1n)).toBe("0.000001");
    expect(formatCUSDT(1_234_567_890n)).toBe("1,234.56789");
    expect(formatCUSDT(-10_000_000n)).toBe("-10");
    expect(parseCUSDT("100")).toBe(100_000_000n);
    expect(parseCUSDT("0.000001")).toBe(1n);
    expect(() => parseCUSDT("1.0000001")).toThrow();
    expect(() => parseCUSDT("abc")).toThrow();
  });
});
