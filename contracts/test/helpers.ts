import { FhevmType } from "@fhevm/hardhat-plugin";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { mine, time } from "@nomicfoundation/hardhat-network-helpers";
import { ethers, fhevm } from "hardhat";
import type { ContractTransactionReceipt } from "ethers";

import type { BlindMines, MockConfidentialUSDT, MockUSDT, NaiveMines } from "../types";

export const UNIT = 10n ** 6n; // 6 decimals
export const cUSDT = (n: number | bigint) => BigInt(n) * UNIT;
export const MAX_STAKE = cUSDT(100);
export const ONE_Q16 = 65536n;
export const BOARD_MASK = 0x1ffffff;

export enum Level {
  CALM = 0,
  CLASSIC = 1,
  WILD = 2,
}
export enum Status {
  NONE = 0,
  ACTIVE = 1,
  SETTLED = 2,
  PUBLISHED = 3,
  ATTESTED = 4,
}
export const ERR = { OK: 0n, INSUFFICIENT_FUNDS: 1n, OVER_CAP: 2n, HOUSE_LIMIT: 3n };

/** Exact tables from the build prompt (asserted against the contract). */
export const TABLES: Record<Level, bigint[]> = {
  [Level.CALM]: [
    65536, 74149, 84742, 96848, 110683, 126495, 144566, 165218, 188821, 215795, 246623, 281855, 322120, 368137, 420728,
    480833, 549523, 628026, 717744, 820279, 937462, 1071386, 1224441, 1399361, 1599270, 1827737,
  ].map(BigInt),
  [Level.CLASSIC]: [
    65536, 86507, 115343, 153791, 205054, 273406, 364541, 486055, 648074, 864099, 1152132, 1536176, 2048235, 2730981,
    3641308, 4855077, 6473436,
  ].map(BigInt),
  [Level.WILD]: [65536, 129761, 259522, 519045, 1038090, 2076180, 4152360].map(BigInt),
};
export const RATIO: Record<Level, [bigint, bigint]> = {
  [Level.CALM]: [8n, 7n],
  [Level.CLASSIC]: [4n, 3n],
  [Level.WILD]: [2n, 1n],
};
export const KMAX: Record<Level, number> = { [Level.CALM]: 25, [Level.CLASSIC]: 16, [Level.WILD]: 6 };
export const WORDS: Record<Level, number> = { [Level.CALM]: 3, [Level.CLASSIC]: 2, [Level.WILD]: 1 };

export const popcount = (x: number) => {
  let c = 0;
  for (let v = x >>> 0; v; v &= v - 1) c++;
  return c;
};
export const tileBit = (i: number) => 1 << i;
/** Bitmask of the first `k` tiles (lowest index first) that are set / not set in `board`. */
export const pickTiles = (board: number, k: number, wantMine: boolean, exclude = 0): number => {
  let m = 0;
  let n = 0;
  for (let i = 0; i < 25 && n < k; i++) {
    const bit = 1 << i;
    if (exclude & bit) continue;
    const isMine = (board & bit) !== 0;
    if (isMine === wantMine) {
      m |= bit;
      n++;
    }
  }
  if (n < k) return -1;
  return m >>> 0;
};

export type Ctx = {
  owner: HardhatEthersSigner;
  alice: HardhatEthersSigner;
  bob: HardhatEthersSigner;
  carol: HardhatEthersSigner;
  attacker: HardhatEthersSigner;
  keeper: HardhatEthersSigner;
  others: HardhatEthersSigner[];
  usdt: MockUSDT;
  token: MockConfidentialUSDT;
  game: BlindMines;
  naive: NaiveMines;
  tokenAddr: string;
  gameAddr: string;
  naiveAddr: string;
};

export async function deployFixture(opts: { blindPool?: bigint; naivePool?: bigint; playerBalance?: bigint } = {}) {
  const blindPool = opts.blindPool ?? cUSDT(1_000_000);
  const naivePool = opts.naivePool ?? cUSDT(2_000);
  const playerBalance = opts.playerBalance ?? cUSDT(1_000);
  const [owner, alice, bob, carol, attacker, keeper, ...others] = await ethers.getSigners();

  const usdt = (await (await ethers.getContractFactory("MockUSDT")).deploy()) as unknown as MockUSDT;
  const token = (await (
    await ethers.getContractFactory("MockConfidentialUSDT")
  ).deploy(await usdt.getAddress())) as unknown as MockConfidentialUSDT;
  const tokenAddr = await token.getAddress();
  const game = (await (
    await ethers.getContractFactory("BlindMines")
  ).deploy(tokenAddr, owner.address)) as unknown as BlindMines;
  const naive = (await (
    await ethers.getContractFactory("NaiveMines")
  ).deploy(tokenAddr, owner.address)) as unknown as NaiveMines;
  const gameAddr = await game.getAddress();
  const naiveAddr = await naive.getAddress();

  const ctx: Ctx = {
    owner,
    alice,
    bob,
    carol,
    attacker,
    keeper,
    others,
    usdt,
    token,
    game,
    naive,
    tokenAddr,
    gameAddr,
    naiveAddr,
  };

  // House liquidity
  if (blindPool > 0n) {
    await giveCUSDT(ctx, owner, blindPool);
    await approveGame(ctx, owner, gameAddr);
    await fundPool(ctx, game, owner, blindPool);
  }
  if (naivePool > 0n) {
    await giveCUSDT(ctx, owner, naivePool);
    await approveGame(ctx, owner, naiveAddr);
    await fundPool(ctx, naive, owner, naivePool);
  }
  // Players
  for (const p of [alice, bob, carol]) {
    if (playerBalance > 0n) await giveCUSDT(ctx, p, playerBalance);
    await approveGame(ctx, p, gameAddr);
    await approveGame(ctx, p, naiveAddr);
  }
  // Lab attacker: exactly 1 unit (0.000001 cUSDT)
  await giveCUSDT(ctx, attacker, 1n);
  await approveGame(ctx, attacker, gameAddr);
  await approveGame(ctx, attacker, naiveAddr);
  return ctx;
}

/** Mint mock USDT (1M chunks) and wrap it to `to` as cUSDT. */
export async function giveCUSDT(ctx: Ctx, to: HardhatEthersSigner, amount: bigint) {
  const chunk = cUSDT(1_000_000);
  let left = amount;
  while (left > 0n) {
    const a = left > chunk ? chunk : left;
    await (await ctx.usdt.connect(ctx.owner).mint(ctx.owner.address, a)).wait();
    await (await ctx.usdt.connect(ctx.owner).approve(ctx.tokenAddr, a)).wait();
    await (await ctx.token.connect(ctx.owner).wrap(to.address, a)).wait();
    left -= a;
  }
}

export async function approveGame(ctx: Ctx, who: HardhatEthersSigner, gameAddr: string, until?: number) {
  const u = until ?? (await time.latest()) + 30 * 24 * 3600;
  await (await ctx.token.connect(who).setOperator(gameAddr, u)).wait();
}

export async function enc64(contractAddr: string, user: string, value: bigint) {
  return fhevm.createEncryptedInput(contractAddr, user).add64(value).encrypt();
}

export async function fundPool(ctx: Ctx, g: BlindMines | NaiveMines, who: HardhatEthersSigner, amount: bigint) {
  const e = await enc64(await g.getAddress(), who.address, amount);
  return (await g.connect(who).fundPool(e.handles[0], e.inputProof)).wait();
}

export async function play(
  g: BlindMines | NaiveMines,
  who: HardhatEthersSigner,
  stake: bigint,
  level: Level,
  tiles = 0,
  settleNow = false,
) {
  const e = await enc64(await g.getAddress(), who.address, stake);
  const tx = await g.connect(who).play(e.handles[0], e.inputProof, level, tiles, settleNow);
  const rc = await tx.wait();
  const ev = rc!.logs
    .map((l) => {
      try {
        return g.interface.parseLog(l);
      } catch {
        return null;
      }
    })
    .find((x) => x?.name === "RoundStarted");
  return { roundId: ev!.args.roundId as bigint, rc: rc! };
}

/** Debug-decrypt (mock only, bypasses ACL) — used by tests to inspect ground truth. */
export const peek64 = (h: string) => fhevm.debugger.decryptEuint(FhevmType.euint64, h);
export const peek32 = async (h: string) => Number(await fhevm.debugger.decryptEuint(FhevmType.euint32, h));
export const peek8 = (h: string) => fhevm.debugger.decryptEuint(FhevmType.euint8, h);
export const peekBool = (h: string) => fhevm.debugger.decryptEbool(h);

export async function balanceOf(ctx: Ctx, who: string) {
  const h = await ctx.token.confidentialBalanceOf(who);
  if (h === ethers.ZeroHash) return 0n;
  return peek64(h);
}

/** Real user decryption through the mock relayer (enforces the ACL). */
export const userDecrypt64 = (h: string, contractAddr: string, signer: HardhatEthersSigner) =>
  fhevm.userDecryptEuint(FhevmType.euint64, h, contractAddr, signer);

export async function boardOf(g: BlindMines | NaiveMines, roundId: bigint) {
  const r = await g.getRound(roundId);
  return peek32(r.board);
}

export type PublicDecryptResult = Awaited<ReturnType<typeof fhevm.publicDecrypt>>;

export async function publishAndAttest(
  g: BlindMines | NaiveMines,
  roundId: bigint,
  caller: HardhatEthersSigner,
): Promise<{ res: PublicDecryptResult; rc: ContractTransactionReceipt }> {
  await mine(Number(await g.REVEAL_DELAY_BLOCKS()) + 1);
  await (await g.connect(caller).publishBoard(roundId)).wait();
  const r = await g.getRound(roundId);
  const res = await fhevm.publicDecrypt([r.board]);
  const rc = await (await g.connect(caller).attestBoard(roundId, res.abiEncodedClearValues, res.decryptionProof)).wait();
  return { res, rc: rc! };
}

/** Sum of escrow (stake + locked) over every ACTIVE round. */
export async function escrowOf(g: BlindMines) {
  const n = await g.nextRoundId();
  let sum = 0n;
  for (let i = 1n; i < n; i++) {
    const r = await g.getRound(i);
    if (Number(r.status) === Status.ACTIVE) sum += (await peek64(r.stake)) + (await peek64(r.locked));
  }
  return sum;
}

export const multQ16 = (level: Level, k: number) => TABLES[level][k];
export const payoutFor = (stake: bigint, level: Level, k: number) => (stake * multQ16(level, k)) >> 16n;
export const lockedFor = (stake: bigint, level: Level) => (stake * (multQ16(level, KMAX[level]) - ONE_Q16)) >> 16n;
