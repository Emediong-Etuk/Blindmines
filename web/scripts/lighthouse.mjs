#!/usr/bin/env node
/**
 * Lighthouse for every page, mobile and desktop, several runs each; the median run per page/form factor is kept.
 * Writes proofs/lighthouse.json and proofs/lighthouse.md.
 *
 *   pnpm build && pnpm start -p 3100      # with the deploy's NEXT_PUBLIC_* values in the environment
 *   CHROME_PATH=/path/to/chrome node scripts/lighthouse.mjs [baseUrl]
 *
 * Env: LH_RUNS (default 3), LH_PAGES (comma list, default all pages), LH_BIN (a lighthouse CLI; default
 * `npx lighthouse@12.8.2`). A run that fails (Lighthouse's intermittent NO_NAVSTART) is retried twice.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const base = (process.argv[2] ?? "http://localhost:3100").replace(/\/$/, "");
const runs = Number(process.env.LH_RUNS ?? 3);
const pages = (process.env.LH_PAGES ?? "/,/play,/verify,/lab,/how-it-works,/videos").split(",");
const chrome = process.env.CHROME_PATH ?? process.env.PW_CHROMIUM_PATH;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lh-"));
const proofs = path.resolve(import.meta.dirname, "../../proofs");

const CATS = ["performance", "accessibility", "best-practices", "seo"];
const METRICS = {
  FCP: "first-contentful-paint",
  LCP: "largest-contentful-paint",
  TBT: "total-blocking-time",
  CLS: "cumulative-layout-shift",
  SI: "speed-index",
};

function run(url, form, attempt = 0) {
  const out = path.join(tmp, `r-${Date.now()}.json`);
  const args = [url, "--quiet", "--output=json", `--output-path=${out}`, "--chrome-flags=--headless=new --no-sandbox"];
  if (form === "desktop") args.push("--preset=desktop");
  const [cmd, pre] = process.env.LH_BIN ? [process.env.LH_BIN, []] : ["npx", ["--yes", "lighthouse@12.8.2"]];
  try {
    execFileSync(cmd, [...pre, ...args], { stdio: "ignore", env: { ...process.env, ...(chrome ? { CHROME_PATH: chrome } : {}) } });
  } catch (e) {
    if (attempt >= 2) throw e;
    console.log(`  retry ${url} ${form}`);
    return run(url, form, attempt + 1);
  }
  const r = JSON.parse(fs.readFileSync(out, "utf8"));
  return {
    scores: Object.fromEntries(CATS.map((c) => [c, Math.round((r.categories[c]?.score ?? 0) * 100)])),
    metrics: Object.fromEntries(Object.entries(METRICS).map(([k, id]) => [k, r.audits[id]?.numericValue ?? null])),
    lighthouseVersion: r.lighthouseVersion,
    userAgent: r.environment?.hostUserAgent,
  };
}

const results = [];
for (const page of pages) {
  for (const form of ["mobile", "desktop"]) {
    const all = [];
    for (let i = 0; i < runs; i++) all.push(run(base + page, form));
    all.sort((a, b) => a.scores.performance - b.scores.performance);
    const median = all[Math.floor(all.length / 2)];
    results.push({ page, form, median, performance: all.map((a) => a.scores.performance) });
    console.log(page.padEnd(14), form.padEnd(8), CATS.map((c) => `${c} ${median.scores[c]}`).join("  "), `(perf runs: ${all.map((a) => a.scores.performance).join(", ")})`);
  }
}

const ms = (v) => (v == null ? "-" : v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`);
const md = [
  `# Lighthouse`,
  ``,
  `Generated ${new Date().toISOString()} by \`web/scripts/lighthouse.mjs\` against \`${base}\` (local production build, \`next start\`).`,
  `Lighthouse ${results[0]?.median.lighthouseVersion}, default throttling (mobile: simulated slow 4G and 4× CPU; desktop preset).`,
  `Median of ${runs} run(s) per row, chosen by Performance score; the "runs" column lists every Performance score.`,
  ``,
  `| Page | Form | Performance | Accessibility | Best practices | SEO | FCP | LCP | TBT | CLS | runs |`,
  `|---|---|---|---|---|---|---|---|---|---|---|`,
  ...results.map(
    (r) =>
      `| \`${r.page}\` | ${r.form} | ${r.median.scores.performance} | ${r.median.scores.accessibility} | ${r.median.scores["best-practices"]} | ${r.median.scores.seo} | ${ms(r.median.metrics.FCP)} | ${ms(r.median.metrics.LCP)} | ${ms(r.median.metrics.TBT)} | ${r.median.metrics.CLS?.toFixed(3)} | ${r.performance.join(", ")} |`,
  ),
  ``,
].join("\n");

fs.writeFileSync(path.join(proofs, "lighthouse.json"), JSON.stringify({ generatedAt: new Date().toISOString(), base, runs, results }, null, 2));
fs.writeFileSync(path.join(proofs, "lighthouse.md"), md);
console.log("wrote proofs/lighthouse.{json,md}");
