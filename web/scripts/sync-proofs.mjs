#!/usr/bin/env node
// Copies SEPOLIA proof files (never the mock ones in proofs/local) into web/public/proofs so the site can show the
// recorded evidence. Missing files are simply skipped: the pages then say "not recorded yet" instead of faking data.
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const root = new URL("../../proofs/", import.meta.url).pathname;
const out = new URL("../public/proofs/", import.meta.url).pathname;
const FILES = ["deployments.json", "exploit-results.json", "audit-report.json", "stats.json", "hcu.json", "latency.json", "token-probe.json"];

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
let n = 0;
for (const f of FILES) {
  const src = join(root, f);
  if (existsSync(src)) {
    copyFileSync(src, join(out, f));
    n++;
  }
}
console.log(`sync-proofs: copied ${n} file(s) to public/proofs (${readdirSync(out).join(", ") || "none"})`);
