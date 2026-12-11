import { describe, expect, it } from "vitest";
import { Level, auditRound, multQ16, overall, type RoundEvidence } from "../src";

const GAME = "0x00000000000000000000000000000000000000aa";
const PLAYER = "0x00000000000000000000000000000000000000bb";
const H = "0x" + "11".repeat(32);

/** A complete, honest round: CLASSIC, tiles 0 and 1 opened, mines on tiles 5 and 9 → won at k=2. */
function honest(): RoundEvidence {
  const board = (1 << 5) | (1 << 9);
  const opened = 0b11;
  const m = multQ16(Level.CLASSIC, 2);
  return {
    game: GAME,
    roundId: "7",
    player: PLAYER,
    level: Level.CLASSIC,
    status: 4,
    clicks: 2,
    openedMask: opened,
    boardHandle: H,
    boardClear: board,
    started: { txHash: "0xs", block: 100, boardHandle: H, player: PLAYER },
    settled: { txHash: "0xt", block: 110, multQ16: m, clicks: 2, openedMask: opened, byKeeper: false, payoutTransferToPlayer: true },
    published: { txHash: "0xp", block: 207, boardHandle: H },
    attested: { txHash: "0xa", block: 210, board, won: true, mines: 2, clicks: 2, multQ16: m, kmsVerifiedEvent: true },
    aclGrantsOnBoard: [GAME],
    aclLiveReads: [{ account: PLAYER, role: "player", allowed: false }],
    relayerClear: board,
  };
}

const status = (e: RoundEvidence, id: string) => auditRound(e).find((c) => c.id === id)!.status;

describe("auditRound", () => {
  it("an honest round passes every check", () => {
    const checks = auditRound(honest());
    expect(checks.map((c) => c.status)).toEqual(Array(6).fill("PASS"));
    expect(overall(checks)).toBe("PASS");
  });
  it("a board handle swapped after the bet fails 'sealed'", () => {
    const e = honest();
    e.started!.boardHandle = "0x" + "22".repeat(32);
    expect(status(e, "sealed")).toBe("FAIL");
  });
  it("any ACL grant to a non-game account fails 'acl' (event log or live read)", () => {
    const a = honest();
    a.aclGrantsOnBoard.push(PLAYER);
    expect(status(a, "acl")).toBe("FAIL");
    const b = honest();
    b.aclLiveReads[0].allowed = true;
    expect(status(b, "acl")).toBe("FAIL");
  });
  it("publishing at exactly 96 blocks fails 'delay'; 97 passes", () => {
    const e = honest();
    e.published!.block = e.settled!.block + 96;
    expect(status(e, "delay")).toBe("FAIL");
    e.published!.block = e.settled!.block + 97;
    expect(status(e, "delay")).toBe("PASS");
  });
  it("no KMS event, a stored value that differs, or a relayer re-decryption that differs fails 'kms'", () => {
    const a = honest();
    a.attested!.kmsVerifiedEvent = false;
    expect(status(a, "kms")).toBe("FAIL");
    const b = honest();
    b.boardClear = 0;
    expect(status(b, "kms")).toBe("FAIL");
    const c = honest();
    c.relayerClear = 1;
    expect(status(c, "kms")).toBe("FAIL");
  });
  it("a claimed win on a board with a mine under an opened tile fails 'outcome'", () => {
    const e = honest();
    e.attested!.board = e.attested!.board | 1; // mine on opened tile 0
    e.boardClear = e.attested!.board;
    e.relayerClear = e.attested!.board;
    expect(status(e, "outcome")).toBe("FAIL");
  });
  it("a wrong multiplier, mine count or click count fails 'outcome'", () => {
    for (const mutate of [
      (e: RoundEvidence) => (e.settled!.multQ16 += 1n),
      (e: RoundEvidence) => (e.attested!.multQ16 = 0n),
      (e: RoundEvidence) => (e.attested!.mines = 3),
      (e: RoundEvidence) => (e.attested!.clicks = 3),
    ]) {
      const e = honest();
      mutate(e);
      expect(status(e, "outcome")).toBe("FAIL");
    }
  });
  it("missing payout transfer fails 'payout'", () => {
    const e = honest();
    e.settled!.payoutTransferToPlayer = false;
    expect(status(e, "payout")).toBe("FAIL");
  });
  it("a settled but unpublished round is PENDING, not PASS", () => {
    const e = honest();
    e.status = 2;
    delete e.published;
    delete e.attested;
    e.boardClear = undefined;
    expect(overall(auditRound(e))).toBe("PENDING");
  });
});
