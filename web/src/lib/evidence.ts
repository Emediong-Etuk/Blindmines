"use client";

import { createWalletClient, decodeEventLog, parseAbiItem, type Address, type Hex, type PublicClient } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { ACLAbi, BlindMinesAbi, type Level, type RoundEvidence } from "@blind-mines/shared";
import { chain, publicClient, transport } from "./chain";
import { ADDRESSES, DEPLOY_BLOCK } from "./config";
import type { ZamaSDK } from "@zama-fhe/sdk";
import { loadFhe } from "./fhe-lazy";
import { indexRounds, type IndexedRound } from "./rounds";

/**
 * Browser port of contracts/scripts/lib/evidence.ts: gathers the same RoundEvidence with viem and no wallet, then the
 * page runs the shared auditRound() on it. Every check is recomputed here, in your browser, from public chain data.
 */
const ALLOWED = parseAbiItem("event Allowed(address indexed caller, address indexed account, bytes32 handle)");
const KMS_VERIFIED = parseAbiItem("event PublicDecryptionVerified(bytes32[] handlesList, bytes abiEncodedCleartexts)");
const TRANSFER = parseAbiItem("event ConfidentialTransfer(address indexed from, address indexed to, bytes32 indexed amount)");

export const ROLE_ADDRESSES: { role: string; account?: string }[] = [
  { role: "keeper", account: process.env.NEXT_PUBLIC_KEEPER_ADDRESS },
  { role: "deployer", account: process.env.NEXT_PUBLIC_DEPLOYER_ADDRESS },
];

const CHUNK = 40_000n;
async function aclGrants(pc: PublicClient, game: Address, from: bigint, to: bigint) {
  const grants = new Map<string, string[]>();
  for (let a = from; a <= to; a += CHUNK) {
    const b = a + CHUNK - 1n > to ? to : a + CHUNK - 1n;
    const logs = await pc.getLogs({ address: ADDRESSES.acl, event: ALLOWED, args: { caller: game }, fromBlock: a, toBlock: b });
    for (const l of logs) {
      const h = (l.args.handle as Hex).toLowerCase();
      grants.set(h, [...(grants.get(h) ?? []), l.args.account as string]);
    }
  }
  return grants;
}

let anonSdk: ZamaSDK | undefined;
/** Public decryption needs no signer; the SDK config still wants a wallet client, so we give it a throwaway one. */
async function publicSdk() {
  const { getSdk } = await loadFhe();
  if (!anonSdk) {
    const wc = createWalletClient({ account: privateKeyToAccount(generatePrivateKey()), chain, transport: transport() });
    anonSdk = getSdk(publicClient(), wc);
  }
  return anonSdk;
}

export type GatherProgress = (done: number, total: number) => void;

export async function gatherEvidence(
  game: Address,
  opts: { ids?: string[]; relayer?: boolean; onProgress?: GatherProgress; index?: Map<string, IndexedRound> } = {},
): Promise<{ evidence: RoundEvidence[]; owner: Address }> {
  const pc = publicClient();
  const latest = await pc.getBlockNumber();
  const index = opts.index ?? (await indexRounds(pc, game, { to: latest })).rounds;
  const [grants, owner] = await Promise.all([
    aclGrants(pc, game, DEPLOY_BLOCK, latest),
    pc.readContract({ address: game, abi: BlindMinesAbi, functionName: "owner" }) as Promise<Address>,
  ]);
  const ids = opts.ids ?? [...index.keys()].sort((a, b) => Number(a) - Number(b));
  const roles = [{ role: "owner", account: owner }, ...ROLE_ADDRESSES.filter((r) => r.account)] as { role: string; account: string }[];

  const out: RoundEvidence[] = [];
  let done = 0;
  for (const id of ids) {
    const ix = index.get(id);
    const r = (await pc.readContract({ address: game, abi: BlindMinesAbi, functionName: "getRound", args: [BigInt(id)] })) as {
      player: Address;
      level: number;
      status: number;
      clicks: number;
      openedMask: number;
      boardClear: number;
      board: Hex;
    };
    if (Number(r.status) === 0) continue;
    const board = r.board.toLowerCase();

    let payoutTransferToPlayer = false;
    let kmsVerifiedEvent = false;
    if (ix?.settleTx) {
      const rc = await pc.getTransactionReceipt({ hash: ix.settleTx });
      payoutTransferToPlayer = rc.logs.some((l) => {
        if (l.address.toLowerCase() !== ADDRESSES.cUSDT.toLowerCase()) return false;
        try {
          const e = decodeEventLog({ abi: [TRANSFER], data: l.data, topics: l.topics });
          return e.args.from.toLowerCase() === game.toLowerCase() && e.args.to.toLowerCase() === r.player.toLowerCase();
        } catch {
          return false;
        }
      });
    }
    let attestBlock = 0;
    if (ix?.attestTx) {
      const rc = await pc.getTransactionReceipt({ hash: ix.attestTx });
      attestBlock = Number(rc.blockNumber);
      kmsVerifiedEvent = rc.logs.some((l) => {
        if (l.address.toLowerCase() !== game.toLowerCase()) return false;
        try {
          const e = decodeEventLog({ abi: [KMS_VERIFIED], data: l.data, topics: l.topics });
          return e.args.handlesList.map((h) => h.toLowerCase()).join(",") === board;
        } catch {
          return false;
        }
      });
    }

    const aclLiveReads = await Promise.all(
      [{ role: "player", account: r.player as string }, ...roles].map(async (x) => ({
        ...x,
        allowed: (await pc.readContract({ address: ADDRESSES.acl, abi: ACLAbi, functionName: "isAllowed", args: [r.board, x.account as Address] })) as boolean,
      })),
    );

    const ev: RoundEvidence = {
      game,
      roundId: id,
      player: r.player,
      level: Number(r.level) as Level,
      status: Number(r.status),
      clicks: Number(r.clicks),
      openedMask: Number(r.openedMask),
      boardHandle: board,
      boardClear: Number(r.status) === 4 ? Number(r.boardClear) : undefined,
      started: ix && { txHash: ix.startTx, block: Number(ix.startBlock), boardHandle: ix.board.toLowerCase(), player: ix.player },
      settled:
        ix?.settleTx !== undefined
          ? {
              txHash: ix.settleTx,
              block: Number(ix.settledBlock),
              multQ16: BigInt(ix.multQ16 ?? 0),
              clicks: ix.clicks ?? 0,
              openedMask: ix.openedMask ?? 0,
              byKeeper: !!ix.byKeeper,
              payoutTransferToPlayer,
            }
          : undefined,
      published: ix?.publishTx ? { txHash: ix.publishTx, block: Number(ix.publishedBlock), boardHandle: board } : undefined,
      attested: ix?.attestTx
        ? {
            txHash: ix.attestTx,
            block: attestBlock,
            board: ix.boardClear ?? 0,
            won: !!ix.won,
            mines: ix.mines ?? 0,
            clicks: ix.attestClicks ?? 0,
            multQ16: BigInt(ix.attestMultQ16 ?? 0),
            kmsVerifiedEvent,
          }
        : undefined,
      aclGrantsOnBoard: grants.get(board) ?? [],
      aclLiveReads,
    };
    if (opts.relayer && Number(r.status) >= 3) {
      try {
        const res = await (await publicSdk()).decryption.decryptPublicValues([r.board]);
        const v = res.clearValues[r.board] ?? Object.values(res.clearValues)[0];
        ev.relayerClear = Number(v);
      } catch (e) {
        ev.relayerError = (e as Error).message.slice(0, 80);
      }
    }
    out.push(ev);
    opts.onProgress?.(++done, ids.length);
  }
  return { evidence: out, owner };
}

