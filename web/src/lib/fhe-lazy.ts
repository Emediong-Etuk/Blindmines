"use client";

import type { PublicClient, WalletClient } from "viem";
import type { ZamaSDK } from "@zama-fhe/sdk";

type FheModule = typeof import("./fhe");
let mod: Promise<FheModule> | undefined;

/**
 * The Zama SDK and relayer client are ~0.7 MB of JavaScript. Pages fetch them only when they first encrypt or
 * decrypt, so the landing page and the docs pages never download them. A failed fetch is retried on the next call.
 */
export function loadFhe(): Promise<FheModule> {
  mod ??= import("./fhe").catch((e) => {
    mod = undefined;
    throw e;
  });
  return mod;
}

/** A deferred SDK getter for one signer (the SDK itself caches one instance per address). */
export function lazySdk(pc: PublicClient, wc: WalletClient): () => Promise<ZamaSDK> {
  return () => loadFhe().then((m) => m.getSdk(pc, wc));
}
