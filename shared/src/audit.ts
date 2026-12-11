/**
 * Round audit — pure checks over data gathered from the chain (and, for the board value, from the Zama relayer).
 * The CLI (`pnpm verify`) and the browser (/verify) gather the same `RoundEvidence` with their own RPC client and
 * run exactly these functions. No wallet is needed for any of it.
 */
import { BOARD_MASK, LEVEL_NAMES, Level, REVEAL_DELAY_BLOCKS, multQ16, popcount } from "./math";
import { wilson } from "./stats";

export type CheckStatus = "PASS" | "FAIL" | "PENDING";
export type Check = { id: string; label: string; status: CheckStatus; detail: string };

export type RoundEvidence = {
  game: string;
  roundId: string;
  player: string;
  level: Level;
  status: number; // 0 NONE 1 ACTIVE 2 SETTLED 3 PUBLISHED 4 ATTESTED
  clicks: number;
  openedMask: number;
  boardHandle: string; // from getRound()
  boardClear?: number; // from getRound() (only once ATTESTED)

  started?: { txHash: string; block: number; boardHandle: string; player: string };
  settled?: { txHash: string; block: number; multQ16: bigint; clicks: number; openedMask: number; byKeeper: boolean; payoutTransferToPlayer: boolean };
  published?: { txHash: string; block: number; boardHandle: string };
  attested?: {
    txHash: string;
    block: number;
    board: number;
    won: boolean;
    mines: number;
    clicks: number;
    multQ16: bigint;
    kmsVerifiedEvent: boolean; // PublicDecryptionVerified emitted in the same tx, for [boardHandle]
  };
  /** Every ACL `Allowed` grant ever made on the board handle (account addresses). */
  aclGrantsOnBoard: string[];
  /** Live ACL reads for named accounts (player, owner, keeper, deployer…): true = allowed. */
  aclLiveReads: { account: string; role: string; allowed: boolean }[];
  /** Fresh public decryption of the board via the Zama relayer (only possible once published). */
  relayerClear?: number;
  relayerError?: string;
};

const short = (h?: string) => (h ? `${h.slice(0, 10)}…` : "-");

export function auditRound(e: RoundEvidence): Check[] {
  const checks: Check[] = [];
  const add = (id: string, label: string, status: CheckStatus, detail: string) => checks.push({ id, label, status, detail });
  const lc = (a: string) => a.toLowerCase();

  // 1. Board sealed in the bet transaction, never replaced.
  if (!e.started) add("sealed", "Board sealed in the bet transaction", "FAIL", "RoundStarted event not found");
  else
    add(
      "sealed",
      "Board sealed in the bet transaction",
      lc(e.started.boardHandle) === lc(e.boardHandle) ? "PASS" : "FAIL",
      `handle ${short(e.boardHandle)} created in tx ${short(e.started.txHash)} (block ${e.started.block})`,
    );

  // 2. No account ever held an ACL grant on the board (only the game contract itself).
  const foreign = e.aclGrantsOnBoard.filter((a) => lc(a) !== lc(e.game));
  const liveAllowed = e.aclLiveReads.filter((r) => r.allowed);
  add(
    "acl",
    "Nobody held a key while the round was live",
    foreign.length === 0 && liveAllowed.length === 0 ? "PASS" : "FAIL",
    foreign.length || liveAllowed.length
      ? `grants to: ${[...foreign, ...liveAllowed.map((r) => `${r.role}:${r.account}`)].join(", ")}`
      : `${e.aclGrantsOnBoard.length} ACL grant(s) on the board, all to the game contract; ${e.aclLiveReads.length} accounts checked (${e.aclLiveReads.map((r) => r.role).join(", ")}): none allowed`,
  );

  // 3. Published only after the reorg-safety delay.
  if (!e.settled) add("delay", `Board published > ${REVEAL_DELAY_BLOCKS} blocks after settlement`, "PENDING", "round not settled yet");
  else if (!e.published)
    add("delay", `Board published > ${REVEAL_DELAY_BLOCKS} blocks after settlement`, "PENDING", `settled at block ${e.settled.block}; not published yet`);
  else {
    const gap = e.published.block - e.settled.block;
    add("delay", `Board published > ${REVEAL_DELAY_BLOCKS} blocks after settlement`, gap > REVEAL_DELAY_BLOCKS ? "PASS" : "FAIL", `settled #${e.settled.block} → published #${e.published.block} (${gap} blocks)`);
  }

  // 4. Attested value is the KMS-signed public decryption.
  if (!e.attested) add("kms", "Board value proven by the Zama KMS signatures", "PENDING", e.published ? "published, waiting for attestation" : "not published yet");
  else {
    const relayerOk = e.relayerClear === undefined ? undefined : e.relayerClear === e.attested.board;
    const ok = e.attested.kmsVerifiedEvent && e.boardClear === e.attested.board && relayerOk !== false;
    add(
      "kms",
      "Board value proven by the Zama KMS signatures",
      ok ? "PASS" : "FAIL",
      `checkSignatures passed on-chain (tx ${short(e.attested.txHash)}); attested ${fmtBoard(e.attested.board)}` +
        (e.relayerClear !== undefined ? `; fresh relayer decryption ${relayerOk ? "matches" : "DIFFERS"}` : e.relayerError ? `; relayer re-check unavailable (${e.relayerError})` : ""),
    );
  }

  // 5. Outcome and multiplier recomputed from the board.
  if (!e.attested || !e.settled) add("outcome", "Win/lose and multiplier recomputed from the board", "PENDING", "needs the attested board");
  else {
    const b = e.attested.board;
    const won = (b & e.openedMask) === 0;
    const m = multQ16(e.level, e.clicks);
    const ok =
      (b & ~BOARD_MASK) === 0 &&
      won === e.attested.won &&
      popcount(b) === e.attested.mines &&
      e.settled.multQ16 === m &&
      e.attested.multQ16 === (won ? m : 0n) &&
      e.attested.clicks === e.clicks &&
      e.settled.openedMask === e.openedMask &&
      e.settled.clicks === e.clicks;
    add(
      "outcome",
      "Win/lose and multiplier recomputed from the board",
      ok ? "PASS" : "FAIL",
      `${LEVEL_NAMES[e.level]}, ${e.clicks} tile(s) opened, ${popcount(b & e.openedMask)} mine(s) hit → ${won ? `WON ×${(Number(m) / 65536).toFixed(4)}` : "LOST"}`,
    );
  }

  // 6. A payout transfer to the player exists (amount encrypted; always sent, may be 0).
  if (!e.settled) add("payout", "Payout transfer sent to the player", "PENDING", "not settled yet");
  else
    add(
      "payout",
      "Payout transfer sent to the player",
      e.settled.payoutTransferToPlayer ? "PASS" : "FAIL",
      `ConfidentialTransfer game → player in settle tx ${short(e.settled.txHash)} (amount stays encrypted)` + (e.settled.byKeeper ? "; settled by keeper after idle timeout" : ""),
    );

  return checks;
}

export function fmtBoard(b: number): string {
  return `0b${(b >>> 0).toString(2).padStart(25, "0")} (${popcount(b)} mines)`;
}

export function overall(checks: Check[]): CheckStatus {
  if (checks.some((c) => c.status === "FAIL")) return "FAIL";
  if (checks.some((c) => c.status === "PENDING")) return "PENDING";
  return "PASS";
}

export type LevelAudit = {
  level: string;
  p: number;
  rounds: number;
  tiles: number;
  mines: number;
  observed: number;
  ci95: [number, number];
  insideCI: boolean;
  revealedTiles: number;
  revealedMines: number;
  wins: number;
};

/** Observed mine rate per level over attested boards, with 95% Wilson intervals. */
export function levelStats(rounds: RoundEvidence[]): LevelAudit[] {
  return [Level.CALM, Level.CLASSIC, Level.WILD].map((level) => {
    const rs = rounds.filter((r) => r.level === level && r.attested);
    const mines = rs.reduce((s, r) => s + popcount(r.attested!.board), 0);
    const tiles = rs.length * 25;
    const p = [1 / 8, 1 / 4, 1 / 2][level];
    const w = wilson(mines, tiles);
    return {
      level: LEVEL_NAMES[level],
      p,
      rounds: rs.length,
      tiles,
      mines,
      observed: w.p,
      ci95: [w.lo, w.hi] as [number, number],
      insideCI: tiles > 0 ? p >= w.lo && p <= w.hi : false,
      revealedTiles: rs.reduce((s, r) => s + r.clicks, 0),
      revealedMines: rs.reduce((s, r) => s + popcount(r.attested!.board & r.openedMask), 0),
      wins: rs.filter((r) => r.attested!.won).length,
    };
  });
}
