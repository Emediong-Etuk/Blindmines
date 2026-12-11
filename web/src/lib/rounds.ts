import { parseAbiItem, type Address, type Hex, type PublicClient } from "viem";
import { DEPLOY_BLOCK } from "./config";

export const EV = {
  RoundStarted: parseAbiItem(
    "event RoundStarted(uint256 indexed roundId, address indexed player, uint8 level, bytes32 board, bytes32 stake, bool quick)",
  ),
  TilesRevealed: parseAbiItem("event TilesRevealed(uint256 indexed roundId, uint32 tiles, uint8 clicks, bytes32 hit)"),
  RoundSettled: parseAbiItem(
    "event RoundSettled(uint256 indexed roundId, address indexed player, uint8 clicks, uint32 openedMask, uint256 multQ16, bytes32 payout, bool byKeeper)",
  ),
  BoardPublished: parseAbiItem("event BoardPublished(uint256 indexed roundId, bytes32 board)"),
  BoardAttested: parseAbiItem(
    "event BoardAttested(uint256 indexed roundId, uint32 board, bool won, uint8 mines, uint8 clicks, uint256 multQ16)",
  ),
} as const;

export type IndexedRound = {
  roundId: string;
  player: Address;
  level: number;
  quick: boolean;
  board: Hex;
  startBlock: string;
  startTx: Hex;
  settledBlock?: string;
  settleTx?: Hex;
  clicks?: number;
  openedMask?: number;
  multQ16?: string;
  byKeeper?: boolean;
  publishedBlock?: string;
  publishTx?: Hex;
  attestTx?: Hex;
  boardClear?: number;
  won?: boolean;
  mines?: number;
  attestClicks?: number;
  attestMultQ16?: string;
};

const CHUNK = 40_000n;

/** getLogs in safe block ranges (public RPCs cap the range). */
async function logsChunked<T>(fetch: (from: bigint, to: bigint) => Promise<T[]>, from: bigint, to: bigint): Promise<T[]> {
  const out: T[] = [];
  for (let a = from; a <= to; a += CHUNK) {
    const b = a + CHUNK - 1n > to ? to : a + CHUNK - 1n;
    let tries = 0;
    for (;;) {
      try {
        out.push(...(await fetch(a, b)));
        break;
      } catch (e) {
        if (++tries > 3) throw e;
        await new Promise((r) => setTimeout(r, 600 * tries));
      }
    }
  }
  return out;
}

/** Index all rounds of `game` (optionally only one player's) between `from` and the latest block. */
export async function indexRounds(
  pc: PublicClient,
  game: Address,
  opts: { from?: bigint; to?: bigint; player?: Address; base?: Map<string, IndexedRound> } = {},
) {
  const to = opts.to ?? (await pc.getBlockNumber());
  const from = opts.from ?? DEPLOY_BLOCK;
  const map = opts.base ?? new Map<string, IndexedRound>();
  const get = <E extends (typeof EV)[keyof typeof EV]>(event: E, args?: Record<string, unknown>) =>
    logsChunked((a, b) => pc.getLogs({ address: game, event, args, fromBlock: a, toBlock: b } as never), from, to);

  const [started, settled, published, attested] = await Promise.all([
    get(EV.RoundStarted, opts.player ? { player: opts.player } : undefined),
    get(EV.RoundSettled, opts.player ? { player: opts.player } : undefined),
    get(EV.BoardPublished),
    get(EV.BoardAttested),
  ]);
  type L = { args: Record<string, unknown>; blockNumber: bigint; transactionHash: Hex };
  for (const l of started as unknown as L[]) {
    const a = l.args as { roundId: bigint; player: Address; level: number; board: Hex; quick: boolean };
    map.set(a.roundId.toString(), {
      roundId: a.roundId.toString(),
      player: a.player,
      level: Number(a.level),
      quick: a.quick,
      board: a.board,
      startBlock: l.blockNumber.toString(),
      startTx: l.transactionHash,
    });
  }
  for (const l of settled as unknown as L[]) {
    const a = l.args as { roundId: bigint; clicks: number; openedMask: number; multQ16: bigint; byKeeper: boolean };
    const r = map.get(a.roundId.toString());
    if (!r) continue;
    Object.assign(r, {
      settledBlock: l.blockNumber.toString(),
      settleTx: l.transactionHash,
      clicks: Number(a.clicks),
      openedMask: Number(a.openedMask),
      multQ16: a.multQ16.toString(),
      byKeeper: a.byKeeper,
    });
  }
  for (const l of published as unknown as L[]) {
    const r = map.get((l.args as { roundId: bigint }).roundId.toString());
    if (r) Object.assign(r, { publishedBlock: l.blockNumber.toString(), publishTx: l.transactionHash });
  }
  for (const l of attested as unknown as L[]) {
    const a = l.args as { roundId: bigint; board: number; won: boolean; mines: number; clicks: number; multQ16: bigint };
    const r = map.get(a.roundId.toString());
    if (r)
      Object.assign(r, {
        attestTx: l.transactionHash,
        boardClear: Number(a.board),
        won: a.won,
        mines: Number(a.mines),
        attestClicks: Number(a.clicks),
        attestMultQ16: a.multQ16.toString(),
      });
  }
  return { rounds: map, toBlock: to };
}
