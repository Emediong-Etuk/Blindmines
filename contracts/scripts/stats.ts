/**
 * pnpm stats — fairness statistics over every ATTESTED board (no wallet).
 *  · observed mine rate per level with 95% Wilson interval vs advertised p
 *  · chi-square goodness of fit of per-tile mine counts (24 dof) per level
 *  · observed win rate per (level, k) vs (1 - p)^k
 * Writes proofs/stats.{json,md} (mock: proofs/local/).
 */
import { fhevm } from "hardhat";

import { LEVEL_NAMES, LEVELS, Level, chiSquarePValue, chiSquareUniform, levelStats, popcount, wilson } from "../../shared/src";
import { IS_SEPOLIA, getCtx, writeJson, writeText } from "./lib/context";
import { gatherEvidence } from "./lib/evidence";

async function main() {
  const ctx = await getCtx({ mockPlayers: 0 });
  const aclAddress = (await fhevm.getCoprocessorConfig(ctx.gameAddr)).ACLAddress;
  const ev = (await gatherEvidence(ctx.game, { fromBlock: ctx.fromBlock, aclAddress, token: ctx.tokenAddr, roles: [], relayer: false })).filter((e) => e.attested);
  const levels = levelStats(ev);
  const perTile = [Level.CALM, Level.CLASSIC, Level.WILD].map((level) => {
    const rs = ev.filter((e) => e.level === level);
    const counts = new Array(25).fill(0);
    for (const r of rs) for (let t = 0; t < 25; t++) if ((r.attested!.board >>> t) & 1) counts[t]++;
    const expected = rs.length * LEVELS[level].p;
    const chi2 = rs.length ? chiSquareUniform(counts, expected) : NaN;
    return { level: LEVEL_NAMES[level], boards: rs.length, counts, expectedPerTile: expected, chi2, dof: 24, pValue: rs.length ? chiSquarePValue(chi2, 24) : NaN };
  });
  const winByK = [Level.CALM, Level.CLASSIC, Level.WILD].flatMap((level) => {
    const rs = ev.filter((e) => e.level === level && e.clicks > 0);
    const ks = [...new Set(rs.map((r) => r.clicks))].sort((a, b) => a - b);
    return ks.map((k) => {
      const g = rs.filter((r) => r.clicks === k);
      const wins = g.filter((r) => (r.attested!.board & r.openedMask) === 0).length;
      const w = wilson(wins, g.length);
      const expected = (1 - LEVELS[level].p) ** k;
      return { level: LEVEL_NAMES[level], k, rounds: g.length, wins, observed: w.p, ci95: [w.lo, w.hi], expected, insideCI: expected >= w.lo && expected <= w.hi };
    });
  });
  // Revealed-tile mine rate (what players actually experienced)
  const revealed = levels.map((l) => ({ level: l.level, revealedTiles: l.revealedTiles, revealedMines: l.revealedMines, ...(() => { const w = wilson(l.revealedMines, l.revealedTiles); return { observed: w.p, ci95: [w.lo, w.hi] }; })() }));

  const out = { label: ctx.label, network: IS_SEPOLIA ? "sepolia" : "localhost-mock", generatedAt: new Date().toISOString(), attestedBoards: ev.length, levels, perTile, winByK, revealed };
  writeJson("stats.json", out);
  const pct = (x: number) => (Number.isFinite(x) ? (x * 100).toFixed(2) + "%" : "-");
  const md = [
    `# Blind Mines — fairness statistics (${out.network})`,
    ``,
    `Generated ${out.generatedAt} by \`pnpm stats\` over **${ev.length} attested boards** (no wallet).`,
    ``,
    `## Mine rate per level (all 25 tiles of every attested board)`,
    ``,
    `| Level | advertised p | boards | tiles | mines | observed | 95% Wilson CI | p inside CI? |`,
    `|---|---|---|---|---|---|---|---|`,
    ...levels.map((s) => `| ${s.level} | ${s.p} | ${s.rounds} | ${s.tiles} | ${s.mines} | ${pct(s.observed)} | ${pct(s.ci95[0])} – ${pct(s.ci95[1])} | ${s.tiles ? (s.insideCI ? "yes" : "**no**") : "-"} |`),
    ``,
    `## Per-tile uniformity (chi-square, 24 dof)`,
    ``,
    `| Level | boards | χ² | p-value | verdict (α = 0.01) |`,
    `|---|---|---|---|---|`,
    ...perTile.map((t) => `| ${t.level} | ${t.boards} | ${Number.isFinite(t.chi2) ? t.chi2.toFixed(2) : "-"} | ${Number.isFinite(t.pValue) ? t.pValue.toFixed(3) : "-"} | ${t.boards ? (t.pValue > 0.01 ? "consistent with uniform" : "**reject**") : "-"} |`),
    ``,
    `## Survival per number of revealed tiles`,
    ``,
    `| Level | k | rounds | wins | observed | 95% CI | expected (1-p)^k | inside? |`,
    `|---|---|---|---|---|---|---|---|`,
    ...winByK.map((w) => `| ${w.level} | ${w.k} | ${w.rounds} | ${w.wins} | ${pct(w.observed)} | ${pct(w.ci95[0])} – ${pct(w.ci95[1])} | ${pct(w.expected)} | ${w.insideCI ? "yes" : "no"} |`),
    ``,
    `Small samples give wide intervals; a "no" in an individual (level, k) cell is expected occasionally (5% per cell at 95%).`,
    ``,
  ].join("\n");
  writeText("stats.md", md);
  console.log(md);
  void popcount;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
