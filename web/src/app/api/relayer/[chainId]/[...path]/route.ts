import { serverEnv } from "@/server/env";
import { err } from "@/server/http";
import { clientIp, LimitsUnavailable, limiters } from "@/server/limits";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Pass-through proxy to the Zama relayer, so a mainnet relayer API key never reaches the browser.
 * Only the endpoints the SDK uses are forwarded (found in @fhevm/sdk's relayer module):
 *   GET  v2/keyurl
 *   POST v2/input-proof | v2/user-decrypt | v3/user-decrypt | v2/public-decrypt | v2/delegated-user-decrypt
 *   GET  <one of those>/<jobId>   (async job polling)
 */
const POST_OPS = new Set(["v2/input-proof", "v2/user-decrypt", "v3/user-decrypt", "v2/public-decrypt", "v2/delegated-user-decrypt"]);
const JOB_ID = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_BODY = 1_048_576; // 1 MiB: an input proof for one euint64 is far smaller
const SUPPORTED_CHAINS = new Set(["11155111"]);

function allowed(method: string, path: string[]): boolean {
  const p = path.join("/");
  if (method === "GET" && p === "v2/keyurl") return true;
  if (method === "POST") return POST_OPS.has(p);
  if (method === "GET" && path.length === 3) return POST_OPS.has(path.slice(0, 2).join("/")) && JOB_ID.test(path[2]);
  return false;
}

async function forward(req: Request, ctx: { params: Promise<{ chainId: string; path: string[] }> }) {
  const { chainId, path } = await ctx.params;
  if (!SUPPORTED_CHAINS.has(chainId)) return err(404, "Unsupported chain.");
  if (!allowed(req.method, path)) return err(404, "Not a relayer endpoint this app uses.");
  try {
    const rl = await limiters.relayerPerIp().limit(clientIp(req));
    if (!rl.success) return err(429, "Too many relayer requests. Slow down a little.");
  } catch (e) {
    if (!(e instanceof LimitsUnavailable)) throw e;
    return err(503, "Relayer proxy is not configured.");
  }

  const headers = new Headers();
  const ct = req.headers.get("content-type");
  if (ct) headers.set("content-type", ct);
  for (const [k, v] of req.headers) if (k.toLowerCase().startsWith("x-zama-sdk-")) headers.set(k, v);
  const key = serverEnv().RELAYER_API_KEY;
  if (key) headers.set("x-api-key", key);

  let body: ArrayBuffer | undefined;
  if (req.method === "POST") {
    if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return err(413, "Request too large.");
    body = await req.arrayBuffer();
    if (body.byteLength > MAX_BODY) return err(413, "Request too large.");
  }

  const base = serverEnv().RELAYER_URL.replace(/\/+$/, "");
  const upstream = await fetch(`${base}/${path.join("/")}`, {
    method: req.method,
    headers,
    body,
    signal: AbortSignal.timeout(55_000),
  });
  const out = new Headers();
  for (const h of ["content-type", "retry-after"]) {
    const v = upstream.headers.get(h);
    if (v) out.set(h, v);
  }
  out.set("cache-control", path.join("/") === "v2/keyurl" ? "public, max-age=300" : "no-store");
  return new Response(upstream.body, { status: upstream.status, headers: out });
}

export const GET = forward;
export const POST = forward;
