import { describe, expect, it } from "vitest";
import { chiSquarePValue, chiSquareUniform, percentile, wilson } from "../src";

describe("stats", () => {
  it("wilson interval contains p and narrows with n", () => {
    const a = wilson(25, 100);
    const b = wilson(2500, 10000);
    expect(a.lo).toBeLessThan(0.25);
    expect(a.hi).toBeGreaterThan(0.25);
    expect(b.hi - b.lo).toBeLessThan(a.hi - a.lo);
    expect(wilson(0, 0)).toMatchObject({ lo: 0, hi: 1 });
  });
  it("chi-square of a perfectly uniform sample is 0 with p-value ≈ 1", () => {
    const x = chiSquareUniform(Array(25).fill(40), 40);
    expect(x).toBe(0);
    expect(chiSquarePValue(x, 24)).toBeGreaterThan(0.99);
    expect(chiSquarePValue(80, 24)).toBeLessThan(0.001);
  });
  it("percentile", () => {
    expect(percentile([1, 2, 3, 4, 5], 0.5)).toBe(3);
    expect(percentile([10], 0.95)).toBe(10);
  });
});
