/**
 * Step 1 of the two-step ownership handover (Ownable2Step) for BlindMines and NaiveMines, and a small gas grant
 * so the new owner can accept. The new owner then calls `acceptOwnership()` on each contract from their wallet
 * (Etherscan → Contract → Write Contract). Until they accept, the deployer stays owner.
 * Usage: HANDOVER_OWNER_ADDRESS=0x… pnpm handover
 */
import { ethers } from "hardhat";

import { getCtx, sendLogged } from "./lib/context";

async function main() {
  const to = ethers.getAddress(process.env.HANDOVER_OWNER_ADDRESS ?? "");
  const ctx = await getCtx();
  const gas = ethers.parseEther(process.env.HANDOVER_GAS_ETH ?? "0.001");
  for (const [name, c] of [
    ["BlindMines", ctx.game],
    ["NaiveMines", ctx.naive],
  ] as const) {
    if ((await c.owner()).toLowerCase() === to.toLowerCase()) {
      console.log(`${name}: already owned by ${to}`);
      continue;
    }
    if ((await c.pendingOwner()).toLowerCase() !== to.toLowerCase()) {
      await sendLogged(`${name}.transferOwnership`, name, () => c.connect(ctx.deployer).transferOwnership(to));
    }
    console.log(`${name}: pending owner ${to} → accept at https://sepolia.etherscan.io/address/${await c.getAddress()}#writeContract`);
  }
  if ((await ethers.provider.getBalance(to)) < gas) {
    await sendLogged("handover.gas", "ETH", () => ctx.deployer.sendTransaction({ to, value: gas }));
    console.log(`sent ${ethers.formatEther(gas)} ETH to ${to} for the acceptOwnership transactions`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
