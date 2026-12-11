#!/usr/bin/env node
// CI guard: the client bundle (.next/static) must not contain any server secret.
//  1. The actual values of secret env vars (from the environment or ../.env) must not appear in any client chunk.
//  2. Secret variable NAMES must not appear either (they would mean server code leaked into the client).
//  3. No PEM blocks.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const SECRET_VARS = [
  "DEPLOYER_PK",
  "SPONSOR_PK",
  "KEEPER_PK",
  "LAB_ATTACKER_PK",
  "ETHERSCAN_API_KEY",
  "RELAYER_API_KEY",
  "UPSTASH_REDIS_REST_TOKEN",
  "UPSTASH_REDIS_REST_URL",
  "TURNSTILE_SECRET_KEY",
];

const dir = new URL("../.next/static/", import.meta.url).pathname;
if (!existsSync(dir)) {
  console.error("check-bundle-secrets: run `next build` first (.next/static not found)");
  process.exit(2);
}

const values = new Map();
const envFile = new URL("../../.env", import.meta.url).pathname;
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && SECRET_VARS.includes(m[1]) && m[2].trim().length >= 8) values.set(m[1], m[2].trim());
  }
}
for (const k of SECRET_VARS) if (process.env[k] && process.env[k].length >= 8) values.set(k, process.env[k]);
// A private key may appear without its 0x prefix.
for (const [k, v] of [...values]) if (/^0x[0-9a-fA-F]{64}$/.test(v)) values.set(`${k} (no 0x)`, v.slice(2));

const files = [];
(function walk(d) {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(js|mjs|css|html|json|txt|map)$/.test(f)) files.push(p);
  }
})(dir);

const problems = [];
for (const f of files) {
  const text = readFileSync(f, "utf8");
  for (const [k, v] of values) if (text.includes(v) || text.toLowerCase().includes(v.toLowerCase())) problems.push(`${f}: contains the value of ${k}`);
  for (const k of SECRET_VARS) if (text.includes(k)) problems.push(`${f}: mentions ${k}`);
  if (text.includes("-----BEGIN")) problems.push(`${f}: contains a PEM block`);
}

if (problems.length) {
  console.error("Client bundle secret check FAILED:\n  " + problems.join("\n  "));
  process.exit(1);
}
console.log(`Client bundle secret check passed: ${files.length} files, ${values.size} secret value(s) checked, ${SECRET_VARS.length} names checked.`);
