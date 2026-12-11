import { FhevmType } from "@fhevm/hardhat-plugin";
import { mine, time } from "@nomicfoundation/hardhat-network-helpers";
import { expect } from "chai";
import { ethers, fhevm } from "hardhat";

import type { FunctionFragment } from "ethers";

import type { BlindMines, ReentrantToken } from "../types";
import {
  BOARD_MASK,
  Ctx,
  KMAX,
  Level,
  Status,
  TABLES,
  approveGame,
  balanceOf,
  boardOf,
  cUSDT,
  deployFixture,
  enc64,
  payoutFor,
  peek64,
  pickTiles,
  play,
  popcount,
  publishAndAttest,
} from "./helpers";

const ACL_ABI = [
  "function isAllowed(bytes32 handle, address account) view returns (bool)",
  "function isAllowedForDecryption(bytes32 handle) view returns (bool)",
];

describe("BlindMines — lifecycle, access control, confidentiality", function () {
  let ctx: Ctx;
  let game: BlindMines;

  beforeEach(async function () {
    if (!fhevm.isMock) this.skip();
    ctx = await deployFixture();
    game = ctx.game;
  });

  describe("reveal rules (bitmask)", function () {
    it("rejects 0, out-of-range bits, repeated tiles and exceeding kMax", async function () {
      const { alice } = ctx;
      const { roundId } = await play(game, alice, cUSDT(1), Level.WILD);
      await expect(game.connect(alice).reveal(roundId, 0)).to.be.revertedWithCustomError(game, "NoTiles");
      await expect(game.connect(alice).reveal(roundId, 1 << 25)).to.be.revertedWithCustomError(game, "TilesOutOfRange");
      await expect(game.connect(alice).reveal(roundId, 0x80000000)).to.be.revertedWithCustomError(
        game,
        "TilesOutOfRange",
      );
      await (await game.connect(alice).reveal(roundId, 0b11)).wait();
      await expect(game.connect(alice).reveal(roundId, 0b10)).to.be.revertedWithCustomError(game, "TileAlreadyOpened");
      // WILD kMax = 6: 2 opened + 5 more = 7 > 6
      await expect(game.connect(alice).reveal(roundId, 0b1111100))
        .to.be.revertedWithCustomError(game, "TooManyTiles")
        .withArgs(7, 6);
      await (await game.connect(alice).reveal(roundId, 0b111100)).wait();
      const r = await game.getRound(roundId);
      expect(r.clicks).to.eq(6n);
      expect(r.openedMask).to.eq(0b111111n);
      await expect(game.connect(alice).reveal(roundId, 1 << 10)).to.be.revertedWithCustomError(game, "TooManyTiles");
    });

    it("play validates tiles up front and Quick mode needs tiles", async function () {
      const e = await enc64(ctx.gameAddr, ctx.alice.address, cUSDT(1));
      await expect(game.connect(ctx.alice).play(e.handles[0], e.inputProof, Level.CALM, 0, true)).to.be.revertedWithCustomError(
        game,
        "QuickRoundNeedsTiles",
      );
      await expect(
        game.connect(ctx.alice).play(e.handles[0], e.inputProof, Level.CLASSIC, (1 << 17) - 1, false),
      ).to.be.revertedWithCustomError(game, "TooManyTiles"); // 17 > 16
      await expect(game.connect(ctx.alice).play(e.handles[0], e.inputProof, 3, 1, false)).to.be.reverted; // bad enum
    });

    it("a full kMax batch in one reveal works for every level", async function () {
      for (const [level, p] of [
        [Level.CALM, ctx.alice],
        [Level.CLASSIC, ctx.bob],
        [Level.WILD, ctx.carol],
      ] as const) {
        const all = (2 ** KMAX[level] - 1) >>> 0;
        const { roundId } = await play(game, p, cUSDT(1), level, all, true);
        const r = await game.getRound(roundId);
        expect(r.clicks).to.eq(BigInt(KMAX[level]));
        const board = await boardOf(game, roundId);
        const alive = (board & all) === 0;
        expect(await peek64(r.payout)).to.eq(alive ? payoutFor(cUSDT(1), level, KMAX[level]) : 0n);
      }
    });

    it("hit/alive flags are exact for single and multi-tile reveals", async function () {
      const { alice } = ctx;
      const { roundId } = await play(game, alice, cUSDT(1), Level.CALM);
      const board = await boardOf(game, roundId);
      let opened = 0;
      let alive = true;
      for (const batch of [1, 3, 1, 5]) {
        let tiles = 0;
        for (let i = 0, n = 0; i < 25 && n < batch; i++) {
          if (!(opened & (1 << i))) {
            tiles |= 1 << i;
            n++;
          }
        }
        await (await game.connect(alice).reveal(roundId, tiles)).wait();
        opened |= tiles;
        const hit = (board & tiles) !== 0;
        alive = alive && !hit;
        const r = await game.getRound(roundId);
        expect(await fhevm.debugger.decryptEbool(r.lastHit)).to.eq(hit);
        expect(await fhevm.debugger.decryptEbool(r.alive)).to.eq(alive);
        // the player can read both through the real user-decryption path
        expect(await fhevm.userDecryptEbool(r.lastHit, ctx.gameAddr, alice)).to.eq(hit);
      }
    });

    it("reveal HCU and gas are the same for 1 tile and 10 tiles (constant-cost bitmask)", async function () {
      const { alice, bob } = ctx;
      const a = await play(game, alice, cUSDT(1), Level.CALM);
      const b = await play(game, bob, cUSDT(1), Level.CALM);
      const rc1 = await (await game.connect(alice).reveal(a.roundId, 1)).wait();
      const rc10 = await (await game.connect(bob).reveal(b.roundId, 0x3ff)).wait();
      const h1 = fhevm.computeTransactionHCU(rc1!);
      const h10 = fhevm.computeTransactionHCU(rc10!);
      expect(h1.globalHCU).to.eq(h10.globalHCU);
      expect(h1.maxHCUDepth).to.eq(h10.maxHCUDepth);
      const diff = Number(rc10!.gasUsed - rc1!.gasUsed) / Number(rc1!.gasUsed);
      expect(Math.abs(diff)).to.be.lessThan(0.03);
    });
  });

  describe("round ownership and timing", function () {
    it("one active round per address", async function () {
      const { roundId } = await play(game, ctx.alice, cUSDT(1), Level.CALM);
      const e = await enc64(ctx.gameAddr, ctx.alice.address, cUSDT(1));
      await expect(game.connect(ctx.alice).play(e.handles[0], e.inputProof, Level.CALM, 0, false))
        .to.be.revertedWithCustomError(game, "RoundAlreadyActive")
        .withArgs(roundId);
      await (await game.connect(ctx.alice).settle(roundId)).wait();
      await play(game, ctx.alice, cUSDT(1), Level.CALM); // allowed again
    });

    it("only the player can reveal; strangers can settle only after the idle timeout", async function () {
      const { alice, keeper } = ctx;
      const { roundId } = await play(game, alice, cUSDT(1), Level.CALM);
      await expect(game.connect(keeper).reveal(roundId, 1)).to.be.revertedWithCustomError(game, "NotPlayer");
      await expect(game.connect(keeper).settle(roundId)).to.be.revertedWithCustomError(game, "NotIdleYet");
      await time.increase(29 * 60);
      await expect(game.connect(keeper).settle(roundId)).to.be.revertedWithCustomError(game, "NotIdleYet");
      await time.increase(2 * 60);
      const rc = await (await game.connect(keeper).settle(roundId)).wait();
      const ev = rc!.logs.map((l) => game.interface.parseLog(l)).find((x) => x?.name === "RoundSettled");
      expect(ev!.args.byKeeper).to.eq(true);
    });

    it("idle settle by a stranger pays an alive player at the current multiplier", async function () {
      const { alice, keeper } = ctx;
      const stake = cUSDT(10);
      const before = await balanceOf(ctx, alice.address);
      const { roundId } = await play(game, alice, stake, Level.CLASSIC);
      const board = await boardOf(game, roundId);
      const safe = pickTiles(board, 2, false);
      await (await game.connect(alice).reveal(roundId, safe)).wait();
      await time.increase(31 * 60);
      await (await game.connect(keeper).settle(roundId)).wait();
      expect(await balanceOf(ctx, alice.address)).to.eq(before - stake + payoutFor(stake, Level.CLASSIC, 2));
      expect(await balanceOf(ctx, keeper.address)).to.eq(0n);
    });

    it("double settle and reveal-after-settle revert", async function () {
      const { roundId } = await play(game, ctx.alice, cUSDT(1), Level.CALM, 1, true);
      await expect(game.connect(ctx.alice).settle(roundId))
        .to.be.revertedWithCustomError(game, "WrongStatus")
        .withArgs(Status.ACTIVE, Status.SETTLED);
      await expect(game.connect(ctx.alice).reveal(roundId, 2)).to.be.revertedWithCustomError(game, "WrongStatus");
      await expect(game.connect(ctx.alice).settle(999)).to.be.revertedWithCustomError(game, "WrongStatus");
    });
  });

  describe("publication (reorg-safe) and attestation (KMS proof)", function () {
    it("publishBoard before 96 blocks reverts; after works; double publish reverts", async function () {
      const { roundId, rc } = await play(game, ctx.alice, cUSDT(1), Level.WILD, 1, true);
      const settled = BigInt(rc.blockNumber);
      expect((await game.getRound(roundId)).settledBlock).to.eq(settled);
      // staticCall executes against the next block (latest + 1) without mining one.
      const nextBlock = async () => BigInt(await ethers.provider.getBlockNumber()) + 1n;
      await expect(game.connect(ctx.keeper).publishBoard.staticCall(roundId))
        .to.be.revertedWithCustomError(game, "RevealDelayNotElapsed")
        .withArgs(settled + 96n);
      // Move so that the next block is exactly settled + 96: still too early (needs > 96).
      await mine(Number(settled + 96n - (await nextBlock())));
      expect(await nextBlock()).to.eq(settled + 96n);
      await expect(game.connect(ctx.keeper).publishBoard.staticCall(roundId)).to.be.revertedWithCustomError(
        game,
        "RevealDelayNotElapsed",
      );
      await mine(1); // next block = settled + 97
      const prc = await (await game.connect(ctx.keeper).publishBoard(roundId)).wait();
      expect(BigInt(prc!.blockNumber)).to.eq(settled + 97n);
      expect((await game.getRound(roundId)).status).to.eq(BigInt(Status.PUBLISHED));
      await expect(game.connect(ctx.keeper).publishBoard(roundId)).to.be.revertedWithCustomError(game, "WrongStatus");
    });

    it("cannot publish an ACTIVE round's board", async function () {
      const { roundId } = await play(game, ctx.alice, cUSDT(1), Level.WILD);
      await mine(200);
      await expect(game.publishBoard(roundId)).to.be.revertedWithCustomError(game, "WrongStatus");
    });

    it("valid proof attests; stats and recomputed outcome are correct; double attest reverts", async function () {
      const { alice, keeper } = ctx;
      const tiles = 0b101;
      const { roundId } = await play(game, alice, cUSDT(2), Level.CALM, tiles, true);
      const board = await boardOf(game, roundId);
      const { rc, res } = await publishAndAttest(game, roundId, keeper);
      const r = await game.getRound(roundId);
      expect(r.status).to.eq(BigInt(Status.ATTESTED));
      expect(r.boardClear).to.eq(BigInt(board));
      const ev = rc.logs.map((l) => game.interface.parseLog(l)).find((x) => x?.name === "BoardAttested");
      const won = (board & tiles) === 0;
      expect(ev!.args.won).to.eq(won);
      expect(ev!.args.mines).to.eq(BigInt(popcount(board)));
      expect(ev!.args.multQ16).to.eq(won ? TABLES[Level.CALM][2] : 0n);
      const s = await game.stats(Level.CALM);
      expect(s.rounds).to.eq(1n);
      expect(s.tiles).to.eq(25n);
      expect(s.mines).to.eq(BigInt(popcount(board)));
      expect(s.wins).to.eq(won ? 1n : 0n);
      expect(s.revealedTiles).to.eq(2n);
      expect(s.revealedMines).to.eq(BigInt(popcount(board & tiles)));
      await expect(
        game.attestBoard(roundId, res.abiEncodedClearValues, res.decryptionProof),
      ).to.be.revertedWithCustomError(game, "WrongStatus");
    });

    it("corrupted proof, forged cleartext, another round's proof and wrong ABI types all revert", async function () {
      const { alice, bob, keeper } = ctx;
      const a = await play(game, alice, cUSDT(1), Level.WILD, 1, true);
      const b = await play(game, bob, cUSDT(1), Level.WILD, 1, true);
      await mine(97);
      await (await game.publishBoard(a.roundId)).wait();
      await (await game.publishBoard(b.roundId)).wait();
      const ra = await game.getRound(a.roundId);
      const rb = await game.getRound(b.roundId);
      const pa = await fhevm.publicDecrypt([ra.board]);
      const pb = await fhevm.publicDecrypt([rb.board]);
      const clearA = BigInt(await fhevm.debugger.decryptEuint(FhevmType.euint32, ra.board));

      // corrupted proof (flip a byte in the signature area)
      const proof = ethers.getBytes(pa.decryptionProof);
      proof[proof.length - 5] ^= 0xff;
      await expect(game.connect(keeper).attestBoard(a.roundId, pa.abiEncodedClearValues, proof)).to.be.reverted;
      // empty proof
      await expect(game.connect(keeper).attestBoard(a.roundId, pa.abiEncodedClearValues, "0x")).to.be.reverted;
      // forged cleartext (different board, real proof)
      const forged = ethers.AbiCoder.defaultAbiCoder().encode(["uint32"], [(clearA ^ 1n) & BigInt(BOARD_MASK)]);
      await expect(game.connect(keeper).attestBoard(a.roundId, forged, pa.decryptionProof)).to.be.reverted;
      // another round's (valid!) proof and cleartext
      await expect(game.connect(keeper).attestBoard(a.roundId, pb.abiEncodedClearValues, pb.decryptionProof)).to.be
        .reverted;
      // wrong ABI types (same value encoded as (uint32,uint32))
      const wrongTypes = ethers.AbiCoder.defaultAbiCoder().encode(["uint32", "uint32"], [clearA, 0]);
      await expect(game.connect(keeper).attestBoard(a.roundId, wrongTypes, pa.decryptionProof)).to.be.reverted;
      // and the real one still works afterwards
      await (await game.connect(keeper).attestBoard(a.roundId, pa.abiEncodedClearValues, pa.decryptionProof)).wait();
      expect((await game.getRound(a.roundId)).boardClear).to.eq(clearA);
    });

    it("observed board bits match the player's encrypted lastHit (end-to-end consistency)", async function () {
      const { alice, keeper } = ctx;
      const { roundId } = await play(game, alice, cUSDT(1), Level.WILD);
      await (await game.connect(alice).reveal(roundId, 1 << 7)).wait();
      const hit = await fhevm.userDecryptEbool((await game.getRound(roundId)).lastHit, ctx.gameAddr, alice);
      await (await game.connect(alice).settle(roundId)).wait();
      await publishAndAttest(game, roundId, keeper);
      const b = Number((await game.getRound(roundId)).boardClear);
      expect(((b >> 7) & 1) === 1).to.eq(hit);
    });
  });

  describe("confidentiality (ACL)", function () {
    async function acl() {
      const cfg = await fhevm.getCoprocessorConfig(ctx.gameAddr);
      return new ethers.Contract(cfg.ACLAddress, ACL_ABI, ethers.provider);
    }

    it("nobody holds an ACL grant on a live or settled board; only the game contract does", async function () {
      const a = await acl();
      const { alice, owner, keeper, bob } = ctx;
      const { roundId } = await play(game, alice, cUSDT(1), Level.CLASSIC);
      await (await game.connect(alice).reveal(roundId, 1)).wait();
      const check = async () => {
        const h = (await game.getRound(roundId)).board;
        for (const who of [alice, owner, keeper, bob, ctx.attacker]) {
          expect(await a.isAllowed(h, who.address), `${who.address}`).to.eq(false);
        }
        expect(await a.isAllowed(h, ctx.tokenAddr)).to.eq(false);
        expect(await a.isAllowedForDecryption(h)).to.eq(false);
        expect(await a.isAllowed(h, ctx.gameAddr)).to.eq(true);
        return h;
      };
      const h = await check(); // ACTIVE
      await (await game.connect(alice).settle(roundId)).wait();
      await check(); // SETTLED
      // user decryption through the relayer fails for everyone, including the player and the owner
      for (const who of [alice, owner, keeper]) {
        await expect(fhevm.userDecryptEuint(FhevmType.euint32, h, ctx.gameAddr, who)).to.be.rejected;
      }
      await mine(97);
      await (await game.publishBoard(roundId)).wait();
      expect(await a.isAllowedForDecryption(h)).to.eq(true); // public only after the delay
    });

    it("the player can decrypt their own stake, alive, lastHit, payout and lastError; others cannot", async function () {
      const { alice, bob } = ctx;
      const { roundId } = await play(game, alice, cUSDT(3), Level.CALM, 1, false);
      await (await game.connect(alice).settle(roundId)).wait();
      const r = await game.getRound(roundId);
      expect(await fhevm.userDecryptEuint(FhevmType.euint64, r.stake, ctx.gameAddr, alice)).to.eq(cUSDT(3));
      await fhevm.userDecryptEbool(r.alive, ctx.gameAddr, alice);
      await fhevm.userDecryptEbool(r.lastHit, ctx.gameAddr, alice);
      await fhevm.userDecryptEuint(FhevmType.euint64, r.payout, ctx.gameAddr, alice);
      expect(await fhevm.userDecryptEuint(FhevmType.euint8, await game.lastError(alice.address), ctx.gameAddr, alice)).to.eq(0n);
      for (const h of [r.stake, r.payout]) {
        await expect(fhevm.userDecryptEuint(FhevmType.euint64, h, ctx.gameAddr, bob)).to.be.rejected;
      }
      await expect(fhevm.userDecryptEbool(r.alive, ctx.gameAddr, bob)).to.be.rejected;
      await expect(fhevm.userDecryptEbool(r.lastHit, ctx.gameAddr, bob)).to.be.rejected;
      await expect(
        fhevm.userDecryptEuint(FhevmType.euint8, await game.lastError(alice.address), ctx.gameAddr, bob),
      ).to.be.rejected;
      await expect(fhevm.userDecryptEuint(FhevmType.euint64, await game.pool(), ctx.gameAddr, alice)).to.be.rejected;
    });

    it("locked (house reservation) is not readable by the player", async function () {
      const { roundId } = await play(game, ctx.alice, cUSDT(3), Level.CALM);
      const r = await game.getRound(roundId);
      await expect(fhevm.userDecryptEuint(FhevmType.euint64, r.locked, ctx.gameAddr, ctx.alice)).to.be.rejected;
    });
  });

  describe("admin powers are minimal", function () {
    it("pause blocks only play; reveal/settle/publish/attest keep working", async function () {
      const { alice, bob, owner, keeper } = ctx;
      const live = await play(game, alice, cUSDT(1), Level.CALM);
      const done = await play(game, bob, cUSDT(1), Level.CALM, 1, true);
      await expect(game.connect(alice).pause()).to.be.revertedWithCustomError(game, "OwnableUnauthorizedAccount");
      await (await game.connect(owner).pause()).wait();
      const e = await enc64(ctx.gameAddr, ctx.carol.address, cUSDT(1));
      await expect(game.connect(ctx.carol).play(e.handles[0], e.inputProof, Level.CALM, 0, false)).to.be.revertedWithCustomError(
        game,
        "EnforcedPause",
      );
      await (await game.connect(alice).reveal(live.roundId, 1)).wait();
      await (await game.connect(alice).settle(live.roundId)).wait();
      await publishAndAttest(game, done.roundId, keeper);
      await (await game.connect(owner).unpause()).wait();
      await play(game, ctx.carol, cUSDT(1), Level.CALM);
    });

    it("Ownable2Step handover; new owner can read the pool; renounce is disabled", async function () {
      const { owner, alice } = ctx;
      await (await game.connect(owner).transferOwnership(alice.address)).wait();
      expect(await game.owner()).to.eq(owner.address);
      expect(await game.pendingOwner()).to.eq(alice.address);
      await (await game.connect(alice).acceptOwnership()).wait();
      expect(await game.owner()).to.eq(alice.address);
      expect(await fhevm.userDecryptEuint(FhevmType.euint64, await game.pool(), ctx.gameAddr, alice)).to.eq(
        cUSDT(1_000_000),
      );
      await expect(game.connect(alice).renounceOwnership()).to.be.revertedWithCustomError(game, "RenounceDisabled");
    });

    it("operator approval never lets a third party pull a player's funds through the game", async function () {
      const { alice, attacker } = ctx;
      // alice approved the game as operator. The attacker plays: the game can only pull from msg.sender.
      const before = await balanceOf(ctx, alice.address);
      await play(game, attacker, cUSDT(100), Level.WILD, 1, true);
      expect(await balanceOf(ctx, alice.address)).to.eq(before);
      // There is no function taking a `from` address. The ABI is the proof:
      const fnsWithAddressArg = game.interface.fragments
        .filter((f) => f.type === "function")
        .filter((f) => (f as FunctionFragment).inputs.some((i) => i.type === "address"))
        .map((f) => (f as FunctionFragment).name)
        .sort();
      expect(fnsWithAddressArg).to.deep.eq(["activeRound", "lastError", "transferOwnership"]);
    });

    it("operator expiry is respected: an expired (or revoked) approval makes play revert", async function () {
      const { alice } = ctx;
      await approveGame(ctx, alice, ctx.gameAddr, (await time.latest()) + 60);
      await time.increase(120);
      const e = await enc64(ctx.gameAddr, alice.address, cUSDT(1));
      await expect(game.connect(alice).play(e.handles[0], e.inputProof, Level.CALM, 0, false)).to.be.revertedWithCustomError(
        ctx.token,
        "ERC7984UnauthorizedSpender",
      );
    });

    it("re-entrancy through a hostile token is blocked on every entry point", async function () {
      // The hostile token is also the game's owner, so owner-only functions reach the guard too.
      const evil = (await (await ethers.getContractFactory("ReentrantToken")).deploy()) as unknown as ReentrantToken;
      const evilAddr = await evil.getAddress();
      const g = (await (
        await ethers.getContractFactory("BlindMines")
      ).deploy(evilAddr, evilAddr)) as unknown as BlindMines;
      const gAddr = await g.getAddress();
      const tryPlay = async (mode: number) => {
        await (await evil.arm(gAddr, 1, mode)).wait();
        const e = await enc64(gAddr, ctx.alice.address, 1n);
        return g.connect(ctx.alice).play(e.handles[0], e.inputProof, Level.CALM, 0, false);
      };
      for (const mode of [1, 2, 3, 4, 5, 6, 7]) {
        await expect(tryPlay(mode), `mode ${mode}`).to.be.revertedWithCustomError(g, "ReentrancyGuardReentrantCall");
      }
      // no reentry: works
      await (await tryPlay(0)).wait();
      // reentry during settle's payout transfer
      await (await evil.arm(gAddr, 1, 1)).wait();
      await expect(g.connect(ctx.alice).settle(1)).to.be.revertedWithCustomError(g, "ReentrancyGuardReentrantCall");
    });

    it("owner-only: unpause and renounce reject strangers", async function () {
      await (await game.connect(ctx.owner).pause()).wait();
      await expect(game.connect(ctx.alice).unpause()).to.be.revertedWithCustomError(game, "OwnableUnauthorizedAccount");
      await expect(game.connect(ctx.alice).renounceOwnership()).to.be.revertedWithCustomError(
        game,
        "OwnableUnauthorizedAccount",
      );
    });
  });
});
