import "server-only";
import { createPublicClient, createWalletClient, http, maxUint256, parseEther, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { ERC7984Abi, MockUSDTAbi } from "@blind-mines/shared";
import { ADDRESSES } from "@/lib/config";
import { serverEnv } from "./env";
import { withLock } from "./limits";

function clients(pk: Hex) {
  const transport = http(serverEnv().SEPOLIA_RPC_URL, { retryCount: 2 });
  const account = privateKeyToAccount(pk);
  return {
    account,
    pc: createPublicClient({ chain: sepolia, transport }),
    wc: createWalletClient({ chain: sepolia, transport, account }),
  };
}

export function sponsor() {
  const pk = serverEnv().SPONSOR_PK as Hex | undefined;
  if (!pk) throw new Error("Sponsor wallet is not configured.");
  return clients(pk);
}

export const ethGrant = () => parseEther(serverEnv().GUEST_ETH_GRANT);

/** A failed grant. `sent` lists the transactions that already went out: if it is non-empty, value was spent. */
export class GrantError extends Error {
  constructor(
    message: string,
    readonly sent: Record<string, Hex>,
  ) {
    super(message);
  }
  get nothingSent() {
    return Object.keys(this.sent).length === 0;
  }
}

/** Send ETH, then mint USDTMock to the sponsor and wrap it directly to the guest (zero guest transactions). */
export async function grant(to: Address, opts: { eth: bigint; cusdtUnits: bigint }) {
  const hashes: Record<string, Hex> = {};
  try {
    return await sendGrant(to, opts, hashes);
  } catch (e) {
    throw new GrantError((e as Error).message, { ...hashes });
  }
}

async function sendGrant(to: Address, opts: { eth: bigint; cusdtUnits: bigint }, hashes: Record<string, Hex>) {
  const { pc, wc, account } = sponsor();
  return withLock("sponsor", async () => {
    let nonce = await pc.getTransactionCount({ address: account.address, blockTag: "pending" });
    if (opts.eth > 0n) {
      hashes.eth = await wc.sendTransaction({ to, value: opts.eth, nonce: nonce++ });
    }
    if (opts.cusdtUnits > 0n) {
      const allowance = (await pc.readContract({
        address: ADDRESSES.usdt,
        abi: MockUSDTAbi,
        functionName: "allowance",
        args: [account.address, ADDRESSES.cUSDT],
      })) as bigint;
      hashes.mint = await wc.writeContract({
        address: ADDRESSES.usdt,
        abi: MockUSDTAbi,
        functionName: "mint",
        args: [account.address, opts.cusdtUnits],
        nonce: nonce++,
      });
      if (allowance < opts.cusdtUnits) {
        hashes.approve = await wc.writeContract({
          address: ADDRESSES.usdt,
          abi: MockUSDTAbi,
          functionName: "approve",
          args: [ADDRESSES.cUSDT, maxUint256],
          nonce: nonce++,
        });
      }
      hashes.wrap = await wc.writeContract({
        address: ADDRESSES.cUSDT,
        abi: ERC7984Abi,
        functionName: "wrap",
        args: [to, opts.cusdtUnits],
        nonce: nonce++,
        // Fixed because the approve just before it is not mined yet, so estimation would fail. Measured on Sepolia:
        // wrap uses 817,108–937,149 gas (proofs/sepolia-runs.jsonl, 32 wraps); 600k ran out of gas.
        gas: 1_300_000n,
      });
    }
    // Wait for the last tx so the guest sees funds when we answer.
    const last = hashes.wrap ?? hashes.eth;
    if (last) await pc.waitForTransactionReceipt({ hash: last, timeout: 120_000 });
    return hashes;
  });
}

export async function sponsorBalance(): Promise<bigint> {
  const { pc, account } = sponsor();
  return pc.getBalance({ address: account.address });
}
