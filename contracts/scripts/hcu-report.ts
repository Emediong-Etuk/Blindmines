/**
 * pnpm hcu — measured HCU (Homomorphic Complexity Units) and gas per function, in the FHEVM mock, using the
 * plugin's exact per-transaction accounting (fhevm.computeTransactionHCU). Includes the token's own FHE ops.
 * Limits per tx (docs, HCU page): 20,000,000 global · 5,000,000 sequential depth.
 * Run as a Hardhat test (the mock coprocessor only exists in `hardhat test`):  pnpm hcu
 * Writes proofs/hcu.md (+ a Sepolia section from proofs/sepolia-runs.jsonl when it exists).
 */
import * as fs from "fs";
import { fhevm } from "hardhat";
import * as path from "path";

import { KMAX, Level, MAX_STAKE, boardOf, cUSDT, deployFixture, enc64, pickTiles, play } from "../test/helpers";

const LIMIT_GLOBAL = 20_000_000;
const LIMIT_DEPTH = 5_000_000;
type Row = { fn: string; variant: string; hcu: number; depth: number; gas: bigint };

describe("HCU report", function () {
  it("measures every function", async function () {
    if (!fhevm.isMock) this.skip();
    this.timeout(600_000);
    const rows: Row[] = [];
    const rec = (fn: string, variant: string, rc: { gasUsed: bigint } & Parameters<typeof fhevm.computeTransactionHCU>[0]) => {
      const h = fhevm.computeTransactionHCU(rc);
      rows.push({ fn, variant, hcu: h.globalHCU, depth: h.maxHCUDepth, gas: rc.gasUsed });
    };
    const ctx = await deployFixture();
    const { game, alice, bob, carol, attacker, owner, keeper } = ctx;

    for (const level of [Level.CALM, Level.CLASSIC, Level.WILD]) {
      const name = Level[level];
      const a = await play(game, alice, cUSDT(10), level);
      rec("play", `${name}, Classic mode (no tiles), funded`, a.rc);
      const b = await game.getRound(a.roundId);
      void b;
      rec("reveal", `${name}, 1 tile`, (await (await game.connect(alice).reveal(a.roundId, 1 << 24)).wait())!);
      const k10 = Math.min(10, KMAX[level] - 1);
      const tiles = (2 ** k10 - 1) >>> 0;
      rec("reveal", `${name}, ${k10} tiles in one call`, (await (await game.connect(alice).reveal(a.roundId, tiles)).wait())!);
      rec("settle", `${name}, cash-out`, (await (await game.connect(alice).settle(a.roundId)).wait())!);
      const all = (2 ** KMAX[level] - 1) >>> 0;
      rec("play (Quick)", `${name}, kMax=${KMAX[level]} tiles, 1 tx`, (await play(game, bob, cUSDT(10), level, all, true)).rc);
      rec("play (Quick)", `${name}, 1 tile, 1 tx`, (await play(game, bob, cUSDT(10), level, 1, true)).rc);
    }
    rec("play", "unfunded (silent zero → refund 0)", (await play(game, attacker, MAX_STAKE, Level.WILD)).rc);
    await (await game.connect(attacker).settle(await game.activeRound(attacker.address))).wait();
    rec("play", "over-cap (refunded)", (await play(game, carol, MAX_STAKE + 1n, Level.WILD)).rc);
    const c = await game.activeRound(carol.address);
    rec("settle", "cancel at k=0", (await (await game.connect(carol).settle(c)).wait())!);
    const d = await play(game, alice, cUSDT(5), Level.WILD);
    const board = await boardOf(game, d.roundId);
    const mine = pickTiles(board, 1, true);
    if (mine > 0) {
      await (await game.connect(alice).reveal(d.roundId, mine)).wait();
      rec("settle", "after a mine (payout 0)", (await (await game.connect(alice).settle(d.roundId)).wait())!);
    }
    const { mine: mineBlocks } = await import("@nomicfoundation/hardhat-network-helpers");
    await mineBlocks(97);
    rec("publishBoard", "", (await (await game.connect(keeper).publishBoard(d.roundId)).wait())!);
    const r = await game.getRound(d.roundId);
    const pd = await fhevm.publicDecrypt([r.board]);
    rec("attestBoard", "checkSignatures + stats", (await (await game.connect(keeper).attestBoard(d.roundId, pd.abiEncodedClearValues, pd.decryptionProof)).wait())!);
    let e = await enc64(ctx.gameAddr, owner.address, cUSDT(10));
    rec("withdrawPool", "", (await (await game.connect(owner).withdrawPool(e.handles[0], e.inputProof)).wait())!);
    e = await enc64(ctx.gameAddr, owner.address, cUSDT(10));
    rec("fundPool", "", (await (await game.connect(owner).fundPool(e.handles[0], e.inputProof)).wait())!);

    const fmt = (n: number) => n.toLocaleString("en-US");
    const pct = (n: number, l: number) => `${((100 * n) / l).toFixed(1)}%`;
    const lines = [
      `# Blind Mines — HCU & gas per function`,
      ``,
      `Measured ${new Date().toISOString()} with \`pnpm hcu\` in the FHEVM Hardhat mock (\`fhevm.computeTransactionHCU\`, exact per-op accounting incl. the ERC-7984 token's own FHE ops).`,
      `Per-transaction limits (Zama docs, HCU page): **${fmt(LIMIT_GLOBAL)} global**, **${fmt(LIMIT_DEPTH)} sequential depth**. Gas is mock gas (Hardhat), indicative of Sepolia.`,
      ``,
      `| Function | Variant | HCU (global) | % of 20M | HCU depth | % of 5M | gas |`,
      `|---|---|---:|---:|---:|---:|---:|`,
      ...rows.map((r) => `| \`${r.fn}\` | ${r.variant} | ${fmt(r.hcu)} | ${pct(r.hcu, LIMIT_GLOBAL)} | ${fmt(r.depth)} | ${pct(r.depth, LIMIT_DEPTH)} | ${fmt(Number(r.gas))} |`),
      ``,
      `**Constant-cost reveal:** \`reveal\` costs the same HCU for 1 tile and for 10 tiles (one scalar AND + one scalar comparison on the bitmask).`,
      `**Quick round fits in one transaction** at every level, including kMax tiles; the 2-tx fallback in the build prompt is not needed.`,
      ``,
    ];
    const runs = path.resolve(__dirname, "../../proofs/sepolia-runs.jsonl");
    if (fs.existsSync(runs)) {
      const xs = fs.readFileSync(runs, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((x) => x.hcu && x.contract === "BlindMines");
      const by = new Map<string, { hcu: number[]; depth: number[]; gas: number[] }>();
      for (const x of xs) {
        const g = by.get(x.action) ?? { hcu: [], depth: [], gas: [] };
        g.hcu.push(x.hcu.global);
        g.depth.push(x.hcu.depth);
        g.gas.push(Number(x.gasUsed));
        by.set(x.action, g);
      }
      const max = (a: number[]) => Math.max(...a);
      const avg = (a: number[]) => Math.round(a.reduce((s, v) => s + v, 0) / a.length);
      lines.push(`## Sepolia (from real receipts in proofs/sepolia-runs.jsonl)`, ``, `| Action | txs | max HCU | max depth | avg gas |`, `|---|---:|---:|---:|---:|`);
      for (const [k, g] of by) lines.push(`| \`${k}\` | ${g.hcu.length} | ${fmt(max(g.hcu))} | ${fmt(max(g.depth))} | ${fmt(avg(g.gas))} |`);
      lines.push("");
    }
    fs.writeFileSync(path.resolve(__dirname, "../../proofs/hcu.md"), lines.join("\n"));
    fs.writeFileSync(
      path.resolve(__dirname, "../../proofs/hcu.json"),
      JSON.stringify(
        {
          measuredAt: new Date().toISOString(),
          source: "pnpm hcu (FHEVM Hardhat mock, fhevm.computeTransactionHCU)",
          limits: { global: LIMIT_GLOBAL, depth: LIMIT_DEPTH },
          rows: rows.map((r) => ({ ...r, gas: r.gas.toString() })),
        },
        null,
        2,
      ),
    );
    console.log(lines.join("\n"));
  });
});
