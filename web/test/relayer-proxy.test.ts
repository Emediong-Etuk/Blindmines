import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ROUTE = "@/app/api/relayer/[chainId]/[...path]/route";

async function load() {
  vi.resetModules();
  return import(ROUTE);
}
const ctx = (chainId: string, path: string[]) => ({ params: Promise.resolve({ chainId, path }) });
const req = (method: string, headers: Record<string, string> = {}, body?: BodyInit) =>
  new Request("http://localhost/api/relayer/x", { method, headers: { "x-forwarded-for": "203.0.113.7", ...headers }, body });

describe("relayer proxy", () => {
  let upstream: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("RELAYER_URL", "https://relayer.example");
    vi.stubEnv("RELAYER_API_KEY", "server-side-key");
    upstream = vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json", "set-cookie": "x=1" } }));
    vi.stubGlobal("fetch", upstream);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("forwards only the SDK's endpoints", async () => {
    const { GET, POST } = await load();
    expect((await GET(req("GET"), ctx("11155111", ["v2", "keyurl"]))).status).toBe(200);
    expect((await POST(req("POST", {}, "{}"), ctx("11155111", ["v2", "input-proof"]))).status).toBe(200);
    expect((await GET(req("GET"), ctx("11155111", ["v2", "user-decrypt", "job_123"]))).status).toBe(200);
    for (const p of [["v1", "admin"], ["v2", "keyurl", ".."], ["v2", "user-decrypt", "../../etc"], ["health"]])
      expect((await GET(req("GET"), ctx("11155111", p))).status).toBe(404);
    expect((await POST(req("POST", {}, "{}"), ctx("11155111", ["v2", "keyurl"]))).status).toBe(404);
    expect((await GET(req("GET"), ctx("1", ["v2", "keyurl"]))).status).toBe(404);
    expect(upstream).toHaveBeenCalledTimes(3);
  });

  it("adds the API key server-side and forwards only content-type and x-zama-sdk-* headers", async () => {
    const { POST } = await load();
    const res = await POST(
      req("POST", { "content-type": "application/json", cookie: "session=secret", authorization: "Bearer leak", "x-zama-sdk-version": "3.9.2" }, "{}"),
      ctx("11155111", ["v2", "public-decrypt"]),
    );
    const [url, init] = upstream.mock.calls[0];
    const h = init.headers as Headers;
    expect(url).toBe("https://relayer.example/v2/public-decrypt");
    expect(h.get("x-api-key")).toBe("server-side-key");
    expect(h.get("x-zama-sdk-version")).toBe("3.9.2");
    expect(h.get("cookie")).toBeNull();
    expect(h.get("authorization")).toBeNull();
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.get("x-api-key")).toBeNull();
  });

  it("rejects bodies over 1 MiB", async () => {
    const { POST } = await load();
    const big = new Uint8Array(1_048_577);
    expect((await POST(req("POST", {}, big), ctx("11155111", ["v2", "input-proof"]))).status).toBe(413);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("rate-limits per IP (240/min)", async () => {
    const { GET } = await load();
    const codes: number[] = [];
    for (let i = 0; i < 242; i++) codes.push((await GET(req("GET", { "x-forwarded-for": "198.51.100.9" }), ctx("11155111", ["v2", "keyurl"]))).status);
    expect(codes.filter((c) => c === 200)).toHaveLength(240);
    expect(codes.slice(-2)).toEqual([429, 429]);
  });

  it("fails closed in production without Redis", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { GET } = await load();
    expect((await GET(req("GET"), ctx("11155111", ["v2", "keyurl"]))).status).toBe(503);
    expect(upstream).not.toHaveBeenCalled();
  });
});
