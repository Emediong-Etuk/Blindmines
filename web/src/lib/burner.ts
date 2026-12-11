"use client";

import { openDB, type IDBPDatabase } from "idb";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { Hex } from "viem";

/**
 * Guest burner wallet. TESTNET ONLY.
 * The private key lives only in this browser's IndexedDB. It is never sent to any server.
 */
const DB = "blind-mines";
const STORE = "burner";
const KEY = "guest";

export type BurnerRecord = { pk: Hex; address: Hex; createdAt: number; onboardedAt?: number };

let dbp: Promise<IDBPDatabase> | null = null;
function db() {
  dbp ??= openDB(DB, 1, {
    upgrade(d) {
      if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE);
    },
  });
  return dbp;
}

export async function loadBurner(): Promise<BurnerRecord | undefined> {
  return (await db()).get(STORE, KEY);
}

export async function createBurner(): Promise<BurnerRecord> {
  const existing = await loadBurner();
  if (existing) return existing;
  const pk = generatePrivateKey();
  const rec: BurnerRecord = { pk, address: privateKeyToAccount(pk).address, createdAt: Date.now() };
  await (await db()).put(STORE, rec, KEY);
  return rec;
}

export async function markOnboarded(): Promise<void> {
  const rec = await loadBurner();
  if (rec) await (await db()).put(STORE, { ...rec, onboardedAt: Date.now() }, KEY);
}

export async function importBurner(pk: string): Promise<BurnerRecord> {
  const clean = (pk.trim().startsWith("0x") ? pk.trim() : `0x${pk.trim()}`) as Hex;
  if (!/^0x[0-9a-fA-F]{64}$/.test(clean)) throw new Error("That is not a 32-byte hex private key.");
  const rec: BurnerRecord = { pk: clean, address: privateKeyToAccount(clean).address, createdAt: Date.now() };
  await (await db()).put(STORE, rec, KEY);
  return rec;
}

export async function forgetBurner(): Promise<void> {
  await (await db()).delete(STORE, KEY);
}
