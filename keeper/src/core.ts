/**
 * Keeper core — idempotent. Every action is safe to repeat and safe to race with other keepers or with the
 * frontend: the contract's status gates make a duplicate call revert, which we treat as "someone else did it".
 *
 *  1. settle   ACTIVE rounds idle > IDLE_TIMEOUT (pays alive players their current multiplier)
 *  2. publish  SETTLED rounds once block > settledBlock + 96
 *  3. attest   PUBLISHED rounds: public-decrypt the board via the Zama relayer, submit with the KMS proof
 */
import { Contract, type Signer, type TransactionReceipt } from "ethers";

import { BlindMinesAbi, IDLE_TIMEOUT_S, REVEAL_DELAY_BLOCKS } from "@blind-mines/shared";

export type PublicDecrypt = (handles: string[]) => Promise<{ abiEncodedClearValues: string; decryptionProof: string }>;
export type KeeperAction = {
  ts: string;
  game: string;
  action: "settle" | "publishBoard" | "attestBoard";
  roundId: string;
  txHash?: string;
  block?: number;
  gasUsed?: string;
  latencyMs?: number;
  result: string;
};

export type KeeperOptions = {
  signer: Signer;
  game: string;
  publicDecrypt: PublicDecrypt;
  fromRound?: number;
  maxActions?: number;
  dryRun?: boolean;
  log?: (a: KeeperAction) => void;
};

const STATUS = { NONE: 0, ACTIVE: 1, SETTLED: 2, PUBLISHED: 3, ATTESTED: 4 } as const;

export async function runKeeperOnce(o: KeeperOptions): Promise<KeeperAction[]> {
  const provider = o.signer.provider!;
  const g = new Contract(o.game, BlindMinesAbi as unknown as string[], o.signer);
  const done: KeeperAction[] = [];
  const next = Number(await g.nextRoundId());
  const head = await provider.getBlock("latest");
  const now = head!.timestamp;
  const block = head!.number;
  const max = o.maxActions ?? 50;

  const act = async (action: KeeperAction["action"], roundId: number, send: () => Promise<{ wait(): Promise<TransactionReceipt | null> }>) => {
    const t0 = Date.now();
    const base = { ts: new Date().toISOString(), game: o.game, action, roundId: String(roundId) };
    if (o.dryRun) {
      const a = { ...base, result: "dry-run" };
      done.push(a);
      o.log?.(a);
      return;
    }
    try {
      const tx = await send();
      const rc = await tx.wait();
      const a: KeeperAction = { ...base, txHash: rc!.hash, block: rc!.blockNumber, gasUsed: rc!.gasUsed.toString(), latencyMs: Date.now() - t0, result: rc!.status === 1 ? "ok" : "reverted" };
      done.push(a);
      o.log?.(a);
    } catch (e) {
      const msg = (e as { shortMessage?: string; message: string }).shortMessage ?? (e as Error).message;
      const a: KeeperAction = { ...base, latencyMs: Date.now() - t0, result: `skipped: ${msg.slice(0, 140)}` };
      done.push(a);
      o.log?.(a);
    }
  };

  for (let id = o.fromRound ?? 1; id < next && done.length < max; id++) {
    const r = await g.getRound(id);
    const status = Number(r.status);
    if (status === STATUS.ACTIVE && now > Number(r.lastActionAt) + IDLE_TIMEOUT_S) {
      await act("settle", id, () => g.settle(id));
    } else if (status === STATUS.SETTLED && block > Number(r.settledBlock) + REVEAL_DELAY_BLOCKS) {
      await act("publishBoard", id, () => g.publishBoard(id));
      // fall through to attest on the next pass (the relayer needs the publish block to be visible)
    } else if (status === STATUS.PUBLISHED) {
      let proof: Awaited<ReturnType<PublicDecrypt>> | undefined;
      try {
        proof = await o.publicDecrypt([r.board]);
      } catch (e) {
        const a: KeeperAction = { ts: new Date().toISOString(), game: o.game, action: "attestBoard", roundId: String(id), result: `relayer not ready: ${(e as Error).message.slice(0, 120)}` };
        done.push(a);
        o.log?.(a);
        continue;
      }
      await act("attestBoard", id, () => g.attestBoard(id, proof!.abiEncodedClearValues, proof!.decryptionProof));
    }
  }
  return done;
}

/** Lowest round id that is not ATTESTED yet (lets long-running keepers skip finished history). */
export async function firstOpenRound(signer: Signer, game: string, from = 1): Promise<number> {
  const g = new Contract(game, BlindMinesAbi as unknown as string[], signer);
  const next = Number(await g.nextRoundId());
  for (let id = from; id < next; id++) {
    if (Number((await g.getRound(id)).status) !== STATUS.ATTESTED) return id;
  }
  return next;
}
