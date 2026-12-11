import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Load & abuse on POST /api/onboard with the sponsor mocked (no chain): captcha, per-address and per-IP caps under
 * concurrent bursts, the global daily ETH budget, the kill switch, fail-closed production, and failure handling.
 */
const grant = vi.fn();
vi.mock("@/server/sponsor", async () => {
  const actual = await vi.importActual<typeof import("@/server/sponsor")>("@/server/sponsor");
  return { ...actual, grant: (...a: unknown[]) => grant(...a) };
});

const addr = (i: number) => `0x${(0x1000 + i).toString(16).padStart(40, "0")}`;
const post = (address: string, ip: string, token = "dev") =>
  new Request("http://localhost/api/onboard", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify({ address, turnstileToken: token }),
  });

async function route() {
  vi.resetModules();
  return (await import("@/app/api/onboard/route")).POST;
}

describe("POST /api/onboard under abuse", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("GUEST_ETH_GRANT", "0.02");
    vi.stubEnv("ONBOARD_DAILY_ETH_BUDGET", "1");
    vi.stubEnv("ONBOARD_MAX_PER_IP_PER_DAY", "5");
    grant.mockReset();
    grant.mockImplementation(async () => ({ eth: "0xaa", wrap: "0xbb" }));
  });
  afterEach(() => vi.unstubAllEnvs());

  it("rejects bad bodies and failed captchas without touching the sponsor", async () => {
    const POST = await route();
    expect((await POST(post("not-an-address", "203.0.113.1"))).status).toBe(400);
    expect((await POST(post(addr(1), "203.0.113.1", "forged"))).status).toBe(403);
    const huge = new Request("http://localhost/api/onboard", { method: "POST", body: "x".repeat(20_000), headers: { "x-forwarded-for": "203.0.113.1" } });
    expect((await POST(huge)).status).toBe(400);
    expect(grant).not.toHaveBeenCalled();
  });

  it("a concurrent burst of 25 requests for one address funds it exactly once", async () => {
    const POST = await route();
    const codes = await Promise.all(Array.from({ length: 25 }, (_, i) => POST(post(addr(2), `198.51.100.${i}`)).then((r) => r.status)));
    expect(codes.filter((c) => c === 200)).toHaveLength(1);
    expect(codes.filter((c) => c === 429)).toHaveLength(24);
    expect(grant).toHaveBeenCalledTimes(1);
  });

  it("one IP can create at most ONBOARD_MAX_PER_IP_PER_DAY guests, even in parallel", async () => {
    const POST = await route();
    const codes = await Promise.all(Array.from({ length: 12 }, (_, i) => POST(post(addr(100 + i), "192.0.2.7")).then((r) => r.status)));
    expect(codes.filter((c) => c === 200)).toHaveLength(5);
    expect(codes.filter((c) => c === 429)).toHaveLength(7);
  });

  it("the global daily ETH budget caps total grants across many IPs", async () => {
    vi.stubEnv("ONBOARD_DAILY_ETH_BUDGET", "0.1"); // 5 grants of 0.02
    const POST = await route();
    const codes = await Promise.all(Array.from({ length: 30 }, (_, i) => POST(post(addr(200 + i), `10.0.${i}.1`)).then((r) => r.status)));
    expect(codes.filter((c) => c === 200)).toHaveLength(5);
    expect(codes.filter((c) => c === 503)).toHaveLength(25);
    expect(grant).toHaveBeenCalledTimes(5);
  });

  it("the kill switch stops onboarding before any check", async () => {
    vi.stubEnv("ONBOARD_DISABLED", "1");
    const POST = await route();
    expect((await POST(post(addr(3), "203.0.113.9"))).status).toBe(503);
    expect(grant).not.toHaveBeenCalled();
  });

  it("production without Turnstile or Redis refuses (fails closed)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const POST = await route();
    expect((await POST(post(addr(4), "203.0.113.10"))).status).toBe(403); // the "dev" token is never accepted in production
    vi.stubEnv("TURNSTILE_SECRET_KEY", "test-secret");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ success: true, action: "onboard" })));
    const POST2 = await route();
    expect((await POST2(post(addr(4), "203.0.113.10", "cf-token"))).status).toBe(503);
    vi.unstubAllGlobals();
    expect(grant).not.toHaveBeenCalled();
  });

  it("a failed grant with nothing sent can be retried; a partly sent grant cannot", async () => {
    const { GrantError } = await import("@/server/sponsor");
    const POST = await route();
    grant.mockRejectedValueOnce(new GrantError("rpc down", {}));
    expect((await POST(post(addr(5), "203.0.113.11"))).status).toBe(502);
    expect((await POST(post(addr(5), "203.0.113.11"))).status).toBe(200);

    grant.mockRejectedValueOnce(new GrantError("wrap reverted", { eth: "0xcc" }));
    const partial = await POST(post(addr(6), "203.0.113.12"));
    expect(partial.status).toBe(502);
    expect(await partial.json()).toMatchObject({ txs: { eth: "0xcc" } });
    expect((await POST(post(addr(6), "203.0.113.12"))).status).toBe(429);
  });
});
