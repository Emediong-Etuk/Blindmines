import "server-only";
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { isProd, serverEnv } from "./env";

/**
 * Rate limits and budgets backed by Upstash Redis. Production fails CLOSED without Redis.
 * Local dev without Redis uses an in-memory store (single process only).
 */
type Limiter = {
  limit: (key: string) => Promise<{ success: boolean; reset: number }>;
  /** Give a key its full allowance back (used when a grant failed, so the user can retry). */
  resetUsedTokens: (key: string) => Promise<void>;
};

let redis: Redis | null | undefined;
export function getRedis(): Redis | null {
  if (redis !== undefined) return redis;
  const e = serverEnv();
  redis = e.UPSTASH_REDIS_REST_URL && e.UPSTASH_REDIS_REST_TOKEN ? new Redis({ url: e.UPSTASH_REDIS_REST_URL, token: e.UPSTASH_REDIS_REST_TOKEN }) : null;
  return redis;
}

const mem = new Map<string, { n: number; reset: number }>();
function memLimiter(max: number, windowMs: number, prefix: string): Limiter {
  return {
    async limit(key) {
      const k = `${prefix}:${key}`;
      const now = Date.now();
      const cur = mem.get(k);
      if (!cur || cur.reset < now) {
        mem.set(k, { n: 1, reset: now + windowMs });
        return { success: true, reset: now + windowMs };
      }
      cur.n += 1;
      return { success: cur.n <= max, reset: cur.reset };
    },
    async resetUsedTokens(key) {
      mem.delete(`${prefix}:${key}`);
    },
  };
}

export class LimitsUnavailable extends Error {}

function make(max: number, window: `${number} h` | `${number} m`, prefix: string): Limiter {
  const r = getRedis();
  if (r) return new Ratelimit({ redis: r, limiter: Ratelimit.fixedWindow(max, window), prefix, analytics: false });
  if (isProd()) throw new LimitsUnavailable("Rate limiting is not configured.");
  const ms = parseInt(window) * (window.endsWith("h") ? 3_600_000 : 60_000);
  return memLimiter(max, ms, prefix);
}

export const limiters = {
  onboardPerAddress: () => make(1, "24 h", "bm:onboard:addr"),
  onboardPerIp: () => make(serverEnv().ONBOARD_MAX_PER_IP_PER_DAY, "24 h", "bm:onboard:ip"),
  topupPerAddress: () => make(2, "24 h", "bm:topup:addr"),
  topupPerIp: () => make(serverEnv().ONBOARD_MAX_PER_IP_PER_DAY, "24 h", "bm:topup:ip"),
  labPerIp: () => make(3, "24 h", "bm:lab:ip"),
  relayerPerIp: () => make(240, "1 m", "bm:relayer:ip"),
  roundsPerIp: () => make(120, "1 m", "bm:rounds:ip"),
};

const memBudget = new Map<string, bigint>();
/**
 * Global daily budget (in wei). Atomically reserves `amount`; returns false (and releases) if it would exceed `cap`.
 */
export async function reserveBudget(name: string, amount: bigint, cap: bigint): Promise<boolean> {
  const day = new Date().toISOString().slice(0, 10);
  const key = `bm:budget:${name}:${day}`;
  const r = getRedis();
  if (!r) {
    if (isProd()) throw new LimitsUnavailable("Budget tracking is not configured.");
    const next = (memBudget.get(key) ?? 0n) + amount;
    if (next > cap) return false;
    memBudget.set(key, next);
    return true;
  }
  // Redis INCRBY is int64: track in gwei to stay far from overflow.
  const gwei = Number(amount / 1_000_000_000n);
  const total = await r.incrby(key, gwei);
  await r.expire(key, 2 * 86_400);
  if (BigInt(total) * 1_000_000_000n > cap) {
    await r.decrby(key, gwei);
    return false;
  }
  return true;
}

export async function releaseBudget(name: string, amount: bigint) {
  const day = new Date().toISOString().slice(0, 10);
  const key = `bm:budget:${name}:${day}`;
  const r = getRedis();
  if (r) await r.decrby(key, Number(amount / 1_000_000_000n));
  else memBudget.set(key, (memBudget.get(key) ?? 0n) - amount);
}

/** Short Redis lock so concurrent serverless instances never race on the sponsor's nonce. */
export async function withLock<T>(name: string, fn: () => Promise<T>, ttlMs = 60_000): Promise<T> {
  const r = getRedis();
  if (!r) return fn();
  const key = `bm:lock:${name}`;
  const token = crypto.randomUUID();
  for (let i = 0; i < 40; i++) {
    if (await r.set(key, token, { nx: true, px: ttlMs })) {
      try {
        return await fn();
      } finally {
        if ((await r.get(key)) === token) await r.del(key);
      }
    }
    await new Promise((res) => setTimeout(res, 250 + Math.random() * 250));
  }
  throw new Error("Sponsor is busy. Please retry in a few seconds.");
}

export function clientIp(req: Request): string {
  const xf = req.headers.get("x-forwarded-for");
  return (xf?.split(",")[0] ?? req.headers.get("x-real-ip") ?? "unknown").trim();
}
