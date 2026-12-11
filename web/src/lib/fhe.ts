"use client";

import type { Address, Hex, PublicClient, WalletClient } from "viem";
import { ZamaSDK } from "@zama-fhe/sdk";
import { web } from "@zama-fhe/sdk/web";
import { createConfig } from "@zama-fhe/sdk/viem";
import { sepolia as sepoliaFhe, type FheChain } from "@zama-fhe/sdk/chains";
import { RPC_URL, relayerProxyUrl } from "./config";

/**
 * One ZamaSDK per signer. Encryption runs in the SDK's module worker (`offloadEncrypt: "auto"`), so ZK proof
 * generation never blocks the main thread. Relayer traffic goes through our /api/relayer proxy.
 */
const cache = new Map<string, ZamaSDK>();

export function fheChain(): FheChain {
  return {
    ...sepoliaFhe,
    network: RPC_URL,
    relayerUrl: relayerProxyUrl(window.location.origin),
  } as const satisfies FheChain;
}

export function getSdk(publicClient: PublicClient, walletClient: WalletClient): ZamaSDK {
  const key = walletClient.account?.address ?? "anon";
  let sdk = cache.get(key);
  if (!sdk) {
    const chain = fheChain();
    sdk = new ZamaSDK(
      createConfig({
        chains: [chain],
        publicClient,
        walletClient,
        relayers: { [chain.id]: web({ offloadEncrypt: "auto" }) },
      }),
    );
    cache.set(key, sdk);
  }
  return sdk;
}

export function disposeSdk(address?: string) {
  for (const [k, sdk] of cache) {
    if (!address || k === address) {
      sdk.dispose();
      cache.delete(k);
    }
  }
}

/** Encrypt a uint64 for `contract`, bound to `user`. */
export async function encryptU64(sdk: ZamaSDK, contract: Address, user: Address, value: bigint) {
  const t0 = performance.now();
  const { encryptedValues, inputProof } = await sdk.encrypt({
    values: [{ value, type: "euint64" }],
    contractAddress: contract,
    userAddress: user,
  });
  return { handle: encryptedValues[0] as Hex, inputProof: inputProof as Hex, ms: performance.now() - t0 };
}

/** User-decrypt handles the signer is allowed to read (permit is requested once, ~30 days). */
export async function userDecrypt(sdk: ZamaSDK, items: { handle: Hex; contract: Address }[]) {
  const nonZero = items.filter((i) => !/^0x0+$/.test(i.handle));
  if (!nonZero.length) return {} as Record<Hex, bigint | boolean>;
  const contracts = [...new Set(nonZero.map((i) => i.contract))];
  if (!(await sdk.permits.hasPermit(contracts))) await sdk.permits.grantPermit(contracts);
  const out = await sdk.decryption.decryptValues(
    nonZero.map((i) => ({ encryptedValue: i.handle, contractAddress: i.contract })),
  );
  return out as Record<Hex, bigint | boolean>;
}

/** Public decryption (no signer needed): clear values + ABI-encoded cleartexts + KMS proof. */
export async function publicDecrypt(sdk: ZamaSDK, handles: Hex[]) {
  return sdk.decryption.decryptPublicValues(handles);
}

/** Pre-warm the relayer's FHE public key / transport keypair so the first click is fast. */
export async function warmUp(sdk: ZamaSDK) {
  try {
    await sdk.permits.warmTransportKeyPair();
  } catch {
    /* best effort */
  }
}
