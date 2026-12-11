/** Blind Mines rules in plaintext — mirrors contracts/lib/MinesMath.sol exactly (asserted in tests). */
export enum Level {
  CALM = 0,
  CLASSIC = 1,
  WILD = 2,
}
export const LEVEL_NAMES = ["CALM", "CLASSIC", "WILD"] as const;
export const ONE_Q16 = 65536n;
export const BOARD_MASK = 0x1ffffff;
export const TILES = 25;
export const UNIT = 1_000_000n; // cUSDT has 6 decimals
export const MAX_STAKE = 100n * UNIT;
export const REVEAL_DELAY_BLOCKS = 96;
export const IDLE_TIMEOUT_S = 30 * 60;

export const LEVELS: Record<Level, { n: bigint; d: bigint; kMax: number; words: number; p: number; label: string }> = {
  [Level.CALM]: { n: 8n, d: 7n, kMax: 25, words: 3, p: 1 / 8, label: "Calm" },
  [Level.CLASSIC]: { n: 4n, d: 3n, kMax: 16, words: 2, p: 1 / 4, label: "Classic" },
  [Level.WILD]: { n: 2n, d: 1n, kMax: 6, words: 1, p: 1 / 2, label: "Wild" },
};

export function multQ16(level: Level, k: number): bigint {
  const { n, d, kMax } = LEVELS[level];
  if (k < 0 || k > kMax) throw new Error(`k=${k} out of range for ${LEVEL_NAMES[level]}`);
  if (k === 0) return ONE_Q16;
  return (99n * ONE_Q16 * n ** BigInt(k)) / (100n * d ** BigInt(k));
}
export const maxMultQ16 = (level: Level) => multQ16(level, LEVELS[level].kMax);
export const multTable = (level: Level) => Array.from({ length: LEVELS[level].kMax + 1 }, (_, k) => multQ16(level, k));
export const payoutFor = (stake: bigint, level: Level, k: number) => (stake * multQ16(level, k)) >> 16n;
export const lockedFor = (stake: bigint, level: Level) => (stake * (maxMultQ16(level) - ONE_Q16)) >> 16n;
export const multToNumber = (q16: bigint) => Number(q16) / 65536;
/** Probability of surviving k reveals: (1 - p)^k. */
export const survival = (level: Level, k: number) => (1 - LEVELS[level].p) ** k;

export function popcount(x: number): number {
  let c = 0;
  for (let v = x >>> 0; v; v &= v - 1) c++;
  return c;
}
export const tilesOf = (mask: number) => Array.from({ length: TILES }, (_, i) => i).filter((i) => (mask >>> i) & 1);
export const maskOf = (tiles: number[]) => tiles.reduce((m, i) => (m | (1 << i)) >>> 0, 0);

export function formatCUSDT(units: bigint, maxDecimals = 6): string {
  const neg = units < 0n;
  const a = neg ? -units : units;
  const whole = a / UNIT;
  let frac = (a % UNIT).toString().padStart(6, "0").slice(0, maxDecimals).replace(/0+$/, "");
  const w = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return (neg ? "-" : "") + w + (frac ? "." + frac : "");
}
export function parseCUSDT(s: string): bigint {
  const t = s.trim().replace(/,/g, "");
  if (!/^\d+(\.\d{0,6})?$/.test(t)) throw new Error("invalid amount");
  const [w, f = ""] = t.split(".");
  return BigInt(w) * UNIT + BigInt(f.padEnd(6, "0"));
}
