// Turns coverage/lcov.info (from `hardhat coverage`) into proofs/coverage.{md,json}. No hand-typed numbers.
import { readFileSync, writeFileSync } from "node:fs";

const lcov = readFileSync(new URL("../coverage/lcov.info", import.meta.url), "utf8");
const rows = [];
let cur;
for (const raw of lcov.split("\n")) {
  const line = raw.trim();
  if (line.startsWith("SF:")) rows.push((cur = { file: line.slice(3).split("contracts/contracts/").pop() }));
  const m = /^(LF|LH|BRF|BRH|FNF|FNH):(\d+)$/.exec(line);
  if (m && cur) cur[m[1]] = Number(m[2]);
}
const pct = (h, t) => (t ? (100 * h) / t : null);
const out = rows
  .filter((r) => !r.file.startsWith("test/"))
  .map((r) => ({
    file: r.file,
    lines: { hit: r.LH, total: r.LF, pct: pct(r.LH, r.LF) },
    branches: { hit: r.BRH, total: r.BRF, pct: pct(r.BRH, r.BRF) },
    functions: { hit: r.FNH, total: r.FNF, pct: pct(r.FNH, r.FNF) },
  }));
const f = (x) => (x.pct === null ? "n/a" : `${x.pct.toFixed(1)}% (${x.hit}/${x.total})`);
const md = [
  "# Solidity coverage (Hardhat FHEVM mock)",
  "",
  `Generated ${new Date().toISOString()} by \`RAND_BOARDS=50 SOLIDITY_COVERAGE=true npx hardhat coverage\` then \`node scripts/coverage-summary.mjs\` (50 random boards per level, to keep the statistics suite short under instrumentation). Test-only harnesses and mocks are excluded.`,
  "",
  "| Contract | Lines | Branches | Functions |",
  "|---|---|---|---|",
  ...out.map((r) => `| \`${r.file}\` | ${f(r.lines)} | ${f(r.branches)} | ${f(r.functions)} |`),
  "",
  "`NaiveMines.sol` is the intentionally vulnerable control; its uncovered branches are the revert sides of the `onlyOwner` and `nonReentrant` modifiers on `fundPool`/`withdrawPool` (the same modifiers are fully covered on `BlindMines`).",
].join("\n");
writeFileSync(new URL("../../proofs/coverage.md", import.meta.url), md + "\n");
writeFileSync(new URL("../../proofs/coverage-summary.json", import.meta.url), JSON.stringify({ generatedAt: new Date().toISOString(), rows: out }, null, 2) + "\n");
console.log(md);
