import { describe, expect, it } from "vitest";
import { tileStates } from "@/components/board";

const bits = (...t: number[]) => t.reduce((m, i) => m | (1 << i), 0);

describe("tileStates", () => {
  it("everything is sealed on a fresh board", () => {
    expect(tileStates({ opened: 0 })).toEqual(Array(25).fill("sealed"));
  });
  it("selected, pending and opened tiles", () => {
    const s = tileStates({ opened: bits(0), selected: bits(1), pending: bits(2) });
    expect(s.slice(0, 4)).toEqual(["safe", "selected", "pending", "sealed"]);
  });
  it("a single-tile hit marks that tile as the mine; a multi-tile hit does not single one out", () => {
    expect(tileStates({ opened: bits(3), lastBatch: bits(3), lastHit: true })[3]).toBe("mine");
    const multi = tileStates({ opened: bits(3, 4, 5), lastBatch: bits(4, 5), lastHit: true });
    expect([multi[3], multi[4], multi[5]]).toEqual(["safe", "batch-hit", "batch-hit"]);
  });
  it("once the board is public, every tile is shown, opened ones bright", () => {
    const s = tileStates({ opened: bits(0, 1), board: bits(1, 24) });
    expect([s[0], s[1], s[2], s[24]]).toEqual(["safe", "mine", "dim-safe", "dim-mine"]);
  });
});
