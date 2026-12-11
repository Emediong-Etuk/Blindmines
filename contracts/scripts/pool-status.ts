/** Read-only: decrypt both house pools as the owner and print them (no transactions). */
import { decrypt64, fmt, fresh, getCtx } from "./lib/context";

async function main() {
  const ctx = await getCtx();
  for (const [name, g, addr] of [
    ["BlindMines", ctx.game, ctx.gameAddr],
    ["NaiveMines", ctx.naive, ctx.naiveAddr],
  ] as const) {
    console.log(`${name} pool: ${fmt(await decrypt64(await g.pool(fresh()), addr, ctx.deployer))} cUSDT`);
  }
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
