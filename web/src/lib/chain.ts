import { createPublicClient, fallback, http, type PublicClient } from "viem";
import { sepolia } from "viem/chains";
import { RPC_FALLBACK_URL, RPC_URL } from "./config";

export const chain = sepolia;

/** Primary RPC with an automatic fallback RPC. */
export const transport = () =>
  fallback([http(RPC_URL, { batch: true, retryCount: 2 }), http(RPC_FALLBACK_URL, { retryCount: 2 })], {
    rank: false,
  });

let pc: PublicClient | undefined;
export function publicClient(): PublicClient {
  pc ??= createPublicClient({ chain, transport: transport(), pollingInterval: 2_000 }) as PublicClient;
  return pc;
}
