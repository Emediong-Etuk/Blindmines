/**
 * Blind Mines keeper CLI.
 *   pnpm keeper           # loop every KEEPER_INTERVAL_S (default 60 s)
 *   pnpm --filter ./keeper once   # one pass (what the GitHub Actions cron runs every 10 min)
 * Env: SEPOLIA_RPC_URL, KEEPER_PK, BLIND_MINES_ADDRESS (or proofs/deployments.json), KEEPER_LOG (jsonl path)
 */
import * as dotenv from "dotenv";
import { JsonRpcProvider, NonceManager, Wallet } from "ethers";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { firstOpenRound, runKeeperOnce, type KeeperAction } from "./core";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
dotenv.config({ path: path.join(root, ".env") });

async function main() {
  const once = process.argv.includes("--once");
  const rpc = process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
  const raw = process.env.KEEPER_PK?.trim();
  if (!raw) throw new Error("KEEPER_PK not set");
  const pk = raw.startsWith("0x") ? raw : `0x${raw}`; // MetaMask exports keys without 0x
  let game = process.env.BLIND_MINES_ADDRESS;
  const games: string[] = [];
  const depFile = path.join(root, "proofs/deployments.json");
  if (!game && fs.existsSync(depFile)) {
    const d = JSON.parse(fs.readFileSync(depFile, "utf8"));
    game = d.BlindMines.address;
    if (process.env.KEEPER_INCLUDE_NAIVE !== "0") games.push(d.NaiveMines.address);
  }
  if (!game) throw new Error("BLIND_MINES_ADDRESS not set and proofs/deployments.json missing");
  games.unshift(game);

  const provider = new JsonRpcProvider(rpc, 11155111, { staticNetwork: true });
  const signer = new NonceManager(new Wallet(pk.startsWith("0x") ? pk : `0x${pk}`, provider));
  const { createInstance, SepoliaConfig } = await import("@zama-fhe/relayer-sdk/node");
  const relayerUrl = process.env.RELAYER_URL;
  const instance = await createInstance({ ...SepoliaConfig, network: rpc, ...(relayerUrl ? { relayerUrl } : {}) });
  const publicDecrypt = async (handles: string[]) => {
    const r = await instance.publicDecrypt(handles);
    return { abiEncodedClearValues: r.abiEncodedClearValues, decryptionProof: r.decryptionProof };
  };

  const logFile = process.env.KEEPER_LOG || path.join(root, "proofs/keeper-runs.jsonl");
  const log = (a: KeeperAction) => {
    console.log(`${a.ts} ${a.game.slice(0, 8)} ${a.action.padEnd(12)} #${a.roundId} ${a.result} ${a.txHash ?? ""}`);
    if (a.txHash) fs.appendFileSync(logFile, JSON.stringify({ ...a, script: "keeper", network: "sepolia" }) + "\n");
  };

  console.log(`keeper ${await signer.getAddress()} watching ${games.join(", ")}`);
  const cursors = new Map<string, number>();
  for (;;) {
    for (const g of games) {
      const from = await firstOpenRound(signer, g, cursors.get(g) ?? Number(process.env.KEEPER_FROM_ROUND ?? 1));
      cursors.set(g, from);
      await runKeeperOnce({ signer, game: g, publicDecrypt, fromRound: from, log });
    }
    if (once) break;
    await new Promise((r) => setTimeout(r, Number(process.env.KEEPER_INTERVAL_S ?? 60) * 1000));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
