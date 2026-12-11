import { createPublicClient, http, type Address } from "viem";
import { sepolia } from "viem/chains";
import { ADDRESSES, DEPLOY_BLOCK } from "@/lib/config";
import { indexRounds, type IndexedRound } from "@/lib/rounds";
import { serverEnv } from "@/server/env";
import { err, json } from "@/server/http";
import { clientIp, getRedis, LimitsUnavailable, limiters } from "@/server/limits";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Incremental round index: scans game events with getLogs in safe ranges, keeps a cursor (last indexed block) in
 * Redis, and serves cached JSON. Clients can always fall back to direct RPC reads (lib/rounds.ts is shared).
 */
type Cache = { toBlock: string; rounds: IndexedRound[]; updatedAt: number };
const mem = new Map<string, Cache>();
const FRESH_MS = 20_000;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const which = url.searchParams.get("game") === "naive" ? "naive" : "blind";
  const game = (which === "naive" ? ADDRESSES.naiveMines : ADDRESSES.blindMines) as Address | undefined;
  if (!game) return err(404, "Game not deployed.");
  try {
    const rl = await limiters.roundsPerIp().limit(clientIp(req));
    if (!rl.success) return err(429, "Too many requests.");
  } catch (e) {
    if (!(e instanceof LimitsUnavailable)) throw e;
  }

  const key = `bm:rounds:${game.toLowerCase()}`;
  const redis = getRedis();
  let cache: Cache | undefined = redis ? ((await redis.get<Cache>(key)) ?? undefined) : mem.get(key);

  if (!cache || Date.now() - cache.updatedAt > FRESH_MS) {
    const pc = createPublicClient({ chain: sepolia, transport: http(serverEnv().SEPOLIA_RPC_URL, { retryCount: 2 }) });
    const base = new Map((cache?.rounds ?? []).map((r) => [r.roundId, r]));
    // Re-scan a small overlap so late events (settle/publish/attest of older rounds) are picked up.
    const from = cache ? BigInt(cache.toBlock) - 200n : DEPLOY_BLOCK;
    const { rounds, toBlock } = await indexRounds(pc as never, game, { from: from > DEPLOY_BLOCK ? from : DEPLOY_BLOCK, base });
    cache = {
      toBlock: toBlock.toString(),
      rounds: [...rounds.values()].sort((a, b) => Number(b.roundId) - Number(a.roundId)),
      updatedAt: Date.now(),
    };
    if (redis) await redis.set(key, cache);
    else mem.set(key, cache);
  }

  const limit = Math.min(Number(url.searchParams.get("limit") ?? 500), 5000);
  return json({ game, toBlock: cache.toBlock, updatedAt: cache.updatedAt, total: cache.rounds.length, rounds: cache.rounds.slice(0, limit) });
}
