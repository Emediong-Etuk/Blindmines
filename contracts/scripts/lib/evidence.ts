/** Gather RoundEvidence for every round of a game from the chain (+ relayer). No wallet required. */
import type { Log, LogDescription } from "ethers";
import { ethers, fhevm } from "hardhat";

import { Level, RoundEvidence } from "../../../shared/src";
import type { BlindMines, NaiveMines } from "../../types";
import { ACL_ABI, fresh } from "./context";

const CHUNK = Number(process.env.LOG_CHUNK ?? 9_000);
const aclIface = new ethers.Interface([
  "event Allowed(address indexed caller, address indexed account, bytes32 handle)",
  "event AllowedForDecryption(address indexed caller, bytes32[] handlesList)",
  ...ACL_ABI,
]);
const tokenIface = new ethers.Interface([
  "event ConfidentialTransfer(address indexed from, address indexed to, bytes32 indexed amount)",
]);

export async function getLogsChunked(filter: { address: string; topics?: (string | null | string[])[] }, from: number, to: number): Promise<Log[]> {
  const out: Log[] = [];
  for (let a = from; a <= to; a += CHUNK) {
    const b = Math.min(to, a + CHUNK - 1);
    for (let attempt = 0; ; attempt++) {
      try {
        out.push(...(await ethers.provider.getLogs({ ...filter, fromBlock: a, toBlock: b })));
        break;
      } catch (e) {
        if (attempt >= 4) throw e;
        await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
      }
    }
  }
  return out;
}

export async function gatherEvidence(
  g: BlindMines | NaiveMines,
  opts: { fromBlock: number; aclAddress: string; token: string; roles: { role: string; account: string }[]; relayer?: boolean; onlyIds?: bigint[] },
): Promise<RoundEvidence[]> {
  const game = await g.getAddress();
  const latest = await ethers.provider.getBlockNumber();
  const n = Number(await g.nextRoundId());
  const ids = opts.onlyIds ?? Array.from({ length: n - 1 }, (_, i) => BigInt(i + 1));

  const logs = await getLogsChunked({ address: game }, opts.fromBlock, latest);
  const parsed = logs
    .map((l) => {
      try {
        return { l, e: g.interface.parseLog(l)! };
      } catch {
        return null;
      }
    })
    .filter((x): x is { l: Log; e: LogDescription } => !!x && !!x.e);
  const by = (name: string) => parsed.filter((x) => x.e.name === name);
  const kmsTx = new Set(by("PublicDecryptionVerified").map((x) => `${x.l.transactionHash}:${(x.e.args.handlesList as string[]).map((h) => h.toLowerCase()).join(",")}`));

  // ACL grants made by the game contract, by handle.
  const aclLogs = await getLogsChunked({ address: opts.aclAddress, topics: [aclIface.getEvent("Allowed")!.topicHash, ethers.zeroPadValue(game, 32)] }, opts.fromBlock, latest);
  const grants = new Map<string, string[]>();
  for (const l of aclLogs) {
    const e = aclIface.parseLog(l)!;
    const h = (e.args.handle as string).toLowerCase();
    grants.set(h, [...(grants.get(h) ?? []), e.args.account as string]);
  }
  const acl = new ethers.Contract(opts.aclAddress, ACL_ABI, ethers.provider);

  const out: RoundEvidence[] = [];
  for (const id of ids) {
    const r = await g.getRound(id, fresh());
    if (Number(r.status) === 0) continue;
    const find = (name: string) => by(name).find((x) => x.e.args.roundId === id);
    const st = find("RoundStarted");
    const se = find("RoundSettled");
    const pu = find("BoardPublished");
    const at = find("BoardAttested");
    const board = (r.board as string).toLowerCase();

    let payoutTransferToPlayer = false;
    if (se) {
      const rc = await ethers.provider.getTransactionReceipt(se.l.transactionHash);
      payoutTransferToPlayer = !!rc?.logs.some((l) => {
        if (l.address.toLowerCase() !== opts.token.toLowerCase()) return false;
        try {
          const e = tokenIface.parseLog(l)!;
          return e.args.from.toLowerCase() === game.toLowerCase() && e.args.to.toLowerCase() === (r.player as string).toLowerCase();
        } catch {
          return false;
        }
      });
    }

    const roles = [{ role: "player", account: r.player as string }, ...opts.roles];
    const aclLiveReads = [];
    for (const x of roles) aclLiveReads.push({ ...x, allowed: (await acl.isAllowed(board, x.account)) as boolean });

    const ev: RoundEvidence = {
      game,
      roundId: id.toString(),
      player: r.player,
      level: Number(r.level) as Level,
      status: Number(r.status),
      clicks: Number(r.clicks),
      openedMask: Number(r.openedMask),
      boardHandle: board,
      boardClear: Number(r.status) === 4 ? Number(r.boardClear) : undefined,
      started: st && { txHash: st.l.transactionHash, block: st.l.blockNumber, boardHandle: (st.e.args.board as string).toLowerCase(), player: st.e.args.player },
      settled: se && {
        txHash: se.l.transactionHash,
        block: se.l.blockNumber,
        multQ16: se.e.args.multQ16 as bigint,
        clicks: Number(se.e.args.clicks),
        openedMask: Number(se.e.args.openedMask),
        byKeeper: se.e.args.byKeeper as boolean,
        payoutTransferToPlayer,
      },
      published: pu && { txHash: pu.l.transactionHash, block: pu.l.blockNumber, boardHandle: (pu.e.args.board as string).toLowerCase() },
      attested: at && {
        txHash: at.l.transactionHash,
        block: at.l.blockNumber,
        board: Number(at.e.args.board),
        won: at.e.args.won as boolean,
        mines: Number(at.e.args.mines),
        clicks: Number(at.e.args.clicks),
        multQ16: at.e.args.multQ16 as bigint,
        kmsVerifiedEvent: kmsTx.has(`${at.l.transactionHash}:${board}`),
      },
      aclGrantsOnBoard: grants.get(board) ?? [],
      aclLiveReads,
    };
    if (opts.relayer && Number(r.status) >= 3) {
      try {
        const res = await fhevm.publicDecrypt([board]);
        ev.relayerClear = Number(res.clearValues[board as `0x${string}`] ?? Object.values(res.clearValues)[0]);
      } catch (e) {
        ev.relayerError = (e as Error).message.slice(0, 80);
      }
    }
    out.push(ev);
  }
  return out;
}
