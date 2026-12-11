/**
 * pnpm latency — click → result timings (encrypt → tx mined → user-decrypt of the result).
 * Uses proofs/latency-samples.jsonl collected by sepolia:e2e; with LATENCY_RUN=N it first plays N extra Quick
 * rounds to collect fresh samples. Writes proofs/latency.md (mock: proofs/local/).
 */
import * as fs from "fs";
import { fhevm, network } from "hardhat";
import * as path from "path";

import { percentile } from "../../shared/src";
import { IS_SEPOLIA, OUT, cUSDT, decrypt64, getCtx, playRound, writeText, fresh } from "./lib/context";
import { actor, prepare } from "./lib/wallets";

async function main() {
  const ctx = await getCtx();
  const file = path.join(OUT, "latency-samples.jsonl");
  const extra = Number(process.env.LATENCY_RUN ?? 0);
  if (extra > 0) {
    const who = await actor(ctx, "latency-player", 4);
    await prepare(ctx, who, { minEth: "0.05", cusdt: cUSDT(100), operators: [ctx.gameAddr] });
    for (let i = 0; i < extra; i++) {
      const t0 = Date.now();
      const r = await playRound(ctx, "BlindMines", who, cUSDT(1), i % 3, 1 << (i % 25), true, "play(latency)");
      const t1 = Date.now();
      await decrypt64((await ctx.game.getRound(r.roundId, fresh())).payout, ctx.gameAddr, who);
      const t2 = Date.now();
      fs.appendFileSync(file, JSON.stringify({ ts: new Date().toISOString(), network: network.name, action: "quick", level: i % 3, tiles: 1, encryptMs: r.encryptMs, txMs: t1 - t0 - r.encryptMs, decryptMs: t2 - t1, totalMs: t2 - t0, txHash: r.rc.hash }) + "\n");
      console.log(`  sample ${i + 1}/${extra}: ${((t2 - t0) / 1000).toFixed(1)} s`);
    }
  }
  if (!fs.existsSync(file)) throw new Error(`no samples at ${file} — run sepolia:e2e or LATENCY_RUN=30`);
  const samples = fs.readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((s) => s.network === network.name);
  const groups = new Map<string, typeof samples>();
  for (const s of samples) {
    const k = s.action.startsWith("settle") ? "settle (cash-out / mine)" : s.action;
    groups.set(k, [...(groups.get(k) ?? []), s]);
  }
  groups.set("ALL user actions", samples);
  const sec = (ms: number) => (ms / 1000).toFixed(1) + " s";
  const rows = [...groups.entries()].map(([k, xs]) => {
    const tot = xs.map((x) => x.totalMs);
    return { action: k, n: xs.length, p50: percentile(tot, 0.5), p95: percentile(tot, 0.95), enc: percentile(xs.map((x) => x.encryptMs), 0.5), tx: percentile(xs.map((x) => x.txMs), 0.5), dec: percentile(xs.map((x) => x.decryptMs), 0.5) };
  });
  const md = [
    `# Blind Mines — latency (${IS_SEPOLIA ? "Ethereum Sepolia" : "localhost MOCK — not representative of Sepolia"})`,
    ``,
    `Generated ${new Date().toISOString()} by \`pnpm latency\` from ${samples.length} samples in \`${path.relative(path.resolve(OUT, ".."), file)}\`.`,
    `"Click → result" = encrypt input (if any) + send tx + wait for 1 confirmation + user-decrypt the result via the relayer.`,
    `Measured from a script runner, not a browser: browser WASM encryption may add ~1 s.`,
    ``,
    `| Action | samples | p50 | p95 | median encrypt | median tx | median decrypt |`,
    `|---|---|---|---|---|---|---|`,
    ...rows.map((r) => `| ${r.action} | ${r.n} | ${sec(r.p50)} | ${sec(r.p95)} | ${sec(r.enc)} | ${sec(r.tx)} | ${sec(r.dec)} |`),
    ``,
  ].join("\n");
  writeText("latency.md", md);
  console.log(md);
  void fhevm;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
