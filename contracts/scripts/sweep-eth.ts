/**
 * pnpm sweep — return unused Sepolia ETH from the derived test wallets (proof-script players, keeper, lab actors)
 * to one address, default the sponsor wallet that funds site guests. Leaves each wallet only the fee of this send (gas is estimated).
 *
 * Env: SWEEP_TO (default: the SPONSOR_PK address) · SWEEP_LABELS (comma list; default: every label the scripts use)
 *      SWEEP_DRY=1 to print without sending.
 */
import { Wallet } from "ethers";
import { ethers } from "hardhat";
import { IS_SEPOLIA, getCtx, sendLogged } from "./lib/context";
import { derive } from "./lib/wallets";

const RUN_LABELS = ["v1"];
const DEFAULT_LABELS = RUN_LABELS.flatMap((l) => [
  ...Array.from({ length: 10 }, (_, p) => `e2e-player-${p}-${l}`),
  `keeper-e2e-${l}`,
  `honest-player-${l}`,
  `lab-attacker-blind-${l}`,
  `lab-attacker-naive-${l}`,
  `lab-loot-${l}`,
]);

async function main() {
  if (!IS_SEPOLIA) throw new Error("Sepolia only");
  await getCtx();
  const to = process.env.SWEEP_TO ?? (process.env.SPONSOR_PK ? new Wallet(process.env.SPONSOR_PK).address : undefined);
  if (!to || !ethers.isAddress(to)) throw new Error("Set SWEEP_TO or SPONSOR_PK");
  const labels = process.env.SWEEP_LABELS?.split(",").map((s) => s.trim()) ?? DEFAULT_LABELS;
  const fee = await ethers.provider.getFeeData();
  const maxFee = (fee.maxFeePerGas ?? fee.gasPrice ?? 0n) * 2n;
  const tip = fee.maxPriorityFeePerGas ?? 1n;
  let total = 0n;
  for (const label of labels) {
    const w = derive(label);
    const bal = await ethers.provider.getBalance(w.address);
    // Not a fixed 21,000: on Sepolia today, sending ETH to an empty account costs ~204,600 gas (account creation).
    const gasLimit = ((await ethers.provider.estimateGas({ from: w.address, to, value: 1n })) * 12n) / 10n;
    const cost = gasLimit * maxFee;
    if (bal <= cost * 2n) continue;
    const value = bal - cost;
    console.log(`${label.padEnd(24)} ${w.address} ${ethers.formatEther(bal)} → send ${ethers.formatEther(value)}`);
    total += value;
    if (process.env.SWEEP_DRY === "1") continue;
    await sendLogged("eth.sweep", "ETH", () =>
      w.sendTransaction({ to, value, gasLimit, maxFeePerGas: maxFee, maxPriorityFeePerGas: tip > maxFee ? maxFee : tip }),
    );
  }
  console.log(`swept ${ethers.formatEther(total)} ETH to ${to}${process.env.SWEEP_DRY === "1" ? " (dry run)" : ""}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
