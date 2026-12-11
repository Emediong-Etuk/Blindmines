/**
 * Fund the house pools (owner = deployer).
 *  BlindMines: POOL_BLIND cUSDT (default 5,000,000) — mint mock USDT in 1M chunks → wrap → fundPool.
 *  NaiveMines: POOL_NAIVE cUSDT (default 2,000) — small on purpose, so the phantom-payout drain is quick.
 * Usage: pnpm fund:sepolia
 */
import { ethers } from "hardhat";

import { cUSDT, fmt, fundPool, getCtx, mintAndWrap, myBalance, setOperator, decrypt64 } from "./lib/context";

async function main() {
  const ctx = await getCtx();
  const blind = cUSDT(Number(process.env.POOL_BLIND ?? 5_000_000));
  const naive = cUSDT(Number(process.env.POOL_NAIVE ?? 2_000));
  const owner = ctx.deployer;
  console.log(`[${ctx.label}] owner ${owner.address}  ETH ${ethers.formatEther(await ethers.provider.getBalance(owner.address))}`);

  const have = await myBalance(ctx, owner);
  const need = blind + naive;
  if (have < need) await mintAndWrap(ctx, owner, owner.address, need - have);
  await setOperator(ctx, owner, ctx.gameAddr);
  await setOperator(ctx, owner, ctx.naiveAddr);
  if (blind > 0n) await fundPool(ctx, "BlindMines", blind);
  if (naive > 0n) await fundPool(ctx, "NaiveMines", naive);

  console.log("BlindMines pool:", fmt(await decrypt64(await ctx.game.pool(), ctx.gameAddr, owner)), "cUSDT");
  console.log("NaiveMines pool (naive bookkeeping):", fmt(await decrypt64(await ctx.naive.pool(), ctx.naiveAddr, owner)), "cUSDT");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
