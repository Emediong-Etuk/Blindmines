/**
 * pnpm verify — audit every round of BlindMines with no wallet (< 5 min).
 *
 * For each round: board sealed in the bet tx · no ACL grant to anyone but the game · published > 96 blocks
 * after settlement · attested value carries the KMS signatures (and matches a fresh relayer decryption) ·
 * win/lose and multiplier recomputed from the board · payout transfer exists.
 * Writes proofs/audit-report.json and proofs/audit-report.md (mock: proofs/local/).
 * Exit code 1 if any check FAILS (PENDING rounds are reported, not failed).
 */
import { ethers, fhevm } from "hardhat";

import { LEVEL_NAMES, auditRound, levelStats, overall } from "../../shared/src";
import { IS_SEPOLIA, getCtx, readDeployments, txUrl, writeJson, writeText } from "./lib/context";
import { gatherEvidence } from "./lib/evidence";

async function main() {
  const t0 = Date.now();
  const ctx = await getCtx({ mockPlayers: 0 });
  const roles: { role: string; account: string }[] = [];
  if (IS_SEPOLIA) {
    const d = readDeployments();
    roles.push({ role: "owner", account: d.owner as string }, { role: "deployer", account: d.deployer as string });
    if (d.keeper) roles.push({ role: "keeper", account: d.keeper as string });
    if (d.sponsor) roles.push({ role: "sponsor", account: d.sponsor as string });
  } else {
    roles.push({ role: "owner", account: await ctx.game.owner() }, { role: "keeper", account: ctx.signers[5].address });
  }
  roles.push({ role: "token", account: ctx.tokenAddr });
  const aclAddress = (await fhevm.getCoprocessorConfig(ctx.gameAddr)).ACLAddress;

  const evidence = await gatherEvidence(ctx.game, { fromBlock: ctx.fromBlock, aclAddress, token: ctx.tokenAddr, roles, relayer: process.env.NO_RELAYER !== "1" });
  const rows = evidence.map((e) => ({ e, checks: auditRound(e), verdict: overall(auditRound(e)) }));

  const symbol = { PASS: "✅", FAIL: "❌", PENDING: "⏳" } as const;
  console.log(`\n[${ctx.label}] BlindMines ${ctx.gameAddr} — ${rows.length} round(s)\n`);
  console.log(["round", "level", "status", ...rows[0]?.checks.map((c) => c.id) ?? [], "verdict"].join("\t"));
  for (const r of rows) {
    console.log([`#${r.e.roundId}`, LEVEL_NAMES[r.e.level], ["NONE", "ACTIVE", "SETTLED", "PUBLISHED", "ATTESTED"][r.e.status], ...r.checks.map((c) => symbol[c.status]), r.verdict].join("\t"));
  }
  const fails = rows.filter((r) => r.verdict === "FAIL");
  const pass = rows.filter((r) => r.verdict === "PASS");
  const pending = rows.filter((r) => r.verdict === "PENDING");
  const stats = levelStats(evidence);
  const liveBoards = evidence.filter((e) => e.status <= 2);
  const liveGrants = liveBoards.reduce((s, e) => s + e.aclGrantsOnBoard.filter((a) => a.toLowerCase() !== e.game.toLowerCase()).length + e.aclLiveReads.filter((x) => x.allowed).length, 0);

  const summary = {
    label: ctx.label,
    network: IS_SEPOLIA ? "sepolia" : "localhost-mock",
    generatedAt: new Date().toISOString(),
    game: ctx.gameAddr,
    rounds: rows.length,
    pass: pass.length,
    pending: pending.length,
    fail: fails.length,
    unpublishedBoards: liveBoards.length,
    aclGrantsOnUnpublishedBoards: liveGrants,
    perLevel: stats,
    durationMs: Date.now() - t0,
  };
  console.log(`\nPASS ${pass.length} · PENDING ${pending.length} · FAIL ${fails.length} · ACL grants on ${liveBoards.length} unpublished board(s): ${liveGrants}`);
  for (const s of stats)
    console.log(`  ${s.level.padEnd(8)} p=${s.p}  ${s.tiles ? `observed ${(s.observed * 100).toFixed(2)}% [${(s.ci95[0] * 100).toFixed(2)}, ${(s.ci95[1] * 100).toFixed(2)}] over ${s.tiles} tiles ${s.insideCI ? "✓ inside 95% CI" : "✗ outside 95% CI"}` : "observed n/a (no published boards yet)"}`);

  writeJson("audit-report.json", { summary, rounds: rows.map((r) => ({ ...r.e, verdict: r.verdict, checks: r.checks })) });
  const md = [
    `# Blind Mines — audit report (${summary.network})`,
    ``,
    `Generated ${summary.generatedAt} by \`pnpm verify\` (no wallet). Game: \`${ctx.gameAddr}\`.`,
    ``,
    `**${pass.length} PASS · ${pending.length} PENDING · ${fails.length} FAIL** out of ${rows.length} rounds. ` +
      `ACL grants to any account on the ${liveBoards.length} not-yet-published board(s): **${liveGrants}**.`,
    ``,
    `## Observed mine rate (attested boards)`,
    ``,
    `| Level | advertised p | boards | tiles | mines | observed | 95% Wilson CI | inside? |`,
    `|---|---|---|---|---|---|---|---|`,
    ...stats.map((s) => `| ${s.level} | ${s.p} | ${s.rounds} | ${s.tiles} | ${s.mines} | ${s.tiles ? (s.observed * 100).toFixed(2) + "%" : "-"} | ${s.tiles ? `${(s.ci95[0] * 100).toFixed(2)}–${(s.ci95[1] * 100).toFixed(2)}%` : "-"} | ${s.tiles ? (s.insideCI ? "yes" : "NO") : "-"} |`),
    ``,
    `## Rounds`,
    ``,
    `| Round | Level | Verdict | sealed | acl | delay | kms | outcome | payout | bet tx |`,
    `|---|---|---|---|---|---|---|---|---|---|`,
    ...rows.map((r) => `| ${r.e.roundId} | ${LEVEL_NAMES[r.e.level]} | ${r.verdict} | ${r.checks.map((c) => symbol[c.status]).join(" | ")} | ${r.e.started ? `[${r.e.started.txHash.slice(0, 10)}…](${txUrl(r.e.started.txHash)})` : "-"} |`),
    ``,
  ].join("\n");
  writeText("audit-report.md", md);
  console.log(`\nwrote audit-report.{json,md} in ${(summary.durationMs / 1000).toFixed(1)}s`);
  if (fails.length) process.exit(1);
  void ethers;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
