import { describe, expect, it, vi } from "vitest";

describe("daily sponsor budget", () => {
  it("reserves atomically up to the cap and can release", async () => {
    vi.resetModules();
    vi.stubEnv("NODE_ENV", "test");
    const { reserveBudget, releaseBudget } = await import("@/server/limits");
    const cap = 100n;
    expect(await reserveBudget("t", 60n, cap)).toBe(true);
    expect(await reserveBudget("t", 50n, cap)).toBe(false);
    expect(await reserveBudget("t", 40n, cap)).toBe(true);
    expect(await reserveBudget("t", 1n, cap)).toBe(false);
    await releaseBudget("t", 40n);
    expect(await reserveBudget("t", 40n, cap)).toBe(true);
    vi.unstubAllEnvs();
  });
});
