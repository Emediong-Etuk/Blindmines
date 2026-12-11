/** Read-only: total cUSDT the exploit attacker's loot wallet holds across every exploit run (no transactions). */
import * as fs from "fs";
import * as path from "path";

import { fmt, getCtx, myBalance } from "./lib/context";
import { actor } from "./lib/wallets";

async function main() {
  const ctx = await getCtx();
  const label = process.env.EXPLOIT_LABEL ?? "v1";
  const loot = await actor(ctx, `lab-loot-${label}`, 10);
  const bal = await myBalance(ctx, loot);
  // Count the forwarded (i.e. really paid) Naive wins in the Sepolia tx log, across every exploit run.
  const log = path.resolve(__dirname, "../../proofs/sepolia-runs.jsonl");
  const lines = fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
  const forwards = lines.filter((l) => l.action === "cusdt.transfer(loot)");
  const out = {
    measuredAt: new Date().toISOString(),
    network: ctx.label,
    note: "Cumulative over every exploit-replay run with this label (runs stopped by job limits included). Read via user decryption of the loot wallet's balance.",
    lootWallet: loot.address,
    lootBalance: fmt(bal),
    paidWinsForwarded: forwards.length,
    forwardTxs: forwards.map((l) => l.txHash),
  };
  if (ctx.label === "SEPOLIA") fs.writeFileSync(path.resolve(__dirname, "../../proofs/exploit-loot-total.json"), JSON.stringify(out, null, 2) + "\n");
  console.log(`loot wallet ${loot.address}: ${fmt(bal)} cUSDT from ${forwards.length} paid wins`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
