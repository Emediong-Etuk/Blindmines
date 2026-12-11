// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, ebool, euint8, euint32, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";

import {MinesBoard} from "./lib/MinesBoard.sol";
import {MinesMath} from "./lib/MinesMath.sol";

/// @title MinesCore — round lifecycle shared by BlindMines (the game) and NaiveMines (the vulnerable control).
/// @notice The board, reveal, settlement state machine, reorg-safe publication and KMS-proof attestation live
///         here. The only thing a concrete game decides is the money path: how a stake is taken (`_openStake`)
///         and how a round is paid (`_closeStake`). That is exactly where the two contracts differ.
///
/// State machine:  NONE ─play→ ACTIVE ─reveal*→ ACTIVE ─settle→ SETTLED ─(+96 blocks) publishBoard→ PUBLISHED
///                 ─attestBoard(KMS proof)→ ATTESTED
///
/// Board ACL rule: the encrypted board is only ever `allowThis`. No account — player, owner, keeper, deployer —
/// ever receives an ACL grant to it. It becomes decryptable only through `makePubliclyDecryptable`, and only
/// more than 95 blocks after settlement (Zama reorg guidance).
abstract contract MinesCore is ZamaEthereumConfig, Ownable2Step, Pausable, ReentrancyGuardTransient {
    // ───────────────────────────────────────────── types ─────────────────────────────────────────────
    enum Level {
        CALM,
        CLASSIC,
        WILD
    }
    enum Status {
        NONE,
        ACTIVE,
        SETTLED,
        PUBLISHED,
        ATTESTED
    }

    struct Round {
        address player;
        Level level;
        Status status;
        uint8 clicks; // number of revealed tiles
        uint32 openedMask; // plaintext bitmap of revealed tiles (25 bits)
        uint64 lastActionAt; // timestamp of the last player action
        uint64 settledBlock;
        uint32 boardClear; // set only by attestBoard
        euint32 board; // encrypted mine bitmap — ACL: this contract ONLY
        euint64 stake; // stake accepted by the game (BlindMines: what actually moved, 0 if rejected)
        euint64 locked; // house funds reserved for this round's max net win
        ebool alive; // encrypted: no mine hit so far
        ebool lastHit; // encrypted result of the last reveal (player can user-decrypt)
        euint64 payout; // set at settle (player can user-decrypt)
    }

    struct LevelStats {
        uint64 rounds; // attested rounds
        uint64 tiles; // tiles covered by attested boards (25 per round)
        uint64 mines; // mines found on attested boards
        uint64 wins; // attested rounds where no revealed tile was a mine
        uint64 revealedTiles; // tiles players actually revealed on attested boards
        uint64 revealedMines; // revealed tiles that were mines
    }

    // ─────────────────────────────────────────── constants ───────────────────────────────────────────
    uint256 public constant IDLE_TIMEOUT = 30 minutes;
    /// @dev > 95 blocks, per Zama's ACL reorg-handling guidance for high-value secrets.
    uint256 public constant REVEAL_DELAY_BLOCKS = 96;
    uint32 public constant BOARD_MASK = MinesMath.BOARD_MASK;

    // ──────────────────────────────────────────── storage ────────────────────────────────────────────
    IERC7984 public immutable token;
    uint256 public nextRoundId = 1;
    mapping(uint256 => Round) internal _rounds;
    mapping(address => uint256) public activeRound;
    euint64 internal _pool; // free house liquidity (owner can user-decrypt)
    mapping(address => euint8) internal _lastError; // 0 OK, 1 INSUFFICIENT_FUNDS, 2 OVER_CAP, 3 HOUSE_LIMIT
    mapping(Level => LevelStats) internal _stats;

    // ──────────────────────────────────────────── events ─────────────────────────────────────────────
    event RoundStarted(
        uint256 indexed roundId,
        address indexed player,
        Level level,
        euint32 board,
        euint64 stake,
        bool quick
    );
    event TilesRevealed(uint256 indexed roundId, uint32 tiles, uint8 clicks, ebool hit);
    event RoundSettled(
        uint256 indexed roundId,
        address indexed player,
        uint8 clicks,
        uint32 openedMask,
        uint256 multQ16,
        euint64 payout,
        bool byKeeper
    );
    event BoardPublished(uint256 indexed roundId, euint32 board);
    event BoardAttested(uint256 indexed roundId, uint32 board, bool won, uint8 mines, uint8 clicks, uint256 multQ16);
    event PoolFunded(address indexed from, euint64 amount);
    event PoolWithdrawn(address indexed to, euint64 amount);

    // ──────────────────────────────────────────── errors ─────────────────────────────────────────────
    error RoundAlreadyActive(uint256 roundId);
    error QuickRoundNeedsTiles();
    error NoTiles();
    error TilesOutOfRange();
    error TileAlreadyOpened();
    error TooManyTiles(uint256 requested, uint256 kMax);
    error NotPlayer();
    error WrongStatus(Status expected, Status actual);
    error NotIdleYet(uint256 idleAt);
    error RevealDelayNotElapsed(uint256 publishableAfterBlock);

    constructor(IERC7984 token_, address owner_) Ownable(owner_) {
        token = token_;
        _setPool(FHE.asEuint64(0));
    }

    // ───────────────────────────────────────────── play ──────────────────────────────────────────────

    /// @notice Place a bet, seal a fresh encrypted board, and optionally reveal tiles and settle in the same tx.
    /// @param encStake  encrypted stake (euint64, 6 decimals), bound to (this contract, msg.sender)
    /// @param inputProof ZK proof of knowledge for `encStake`
    /// @param level     CALM / CLASSIC / WILD
    /// @param tiles     bitmask of tiles to reveal right away (0 = none, Classic mode)
    /// @param settleNow Quick round: settle in this same transaction (requires tiles != 0)
    /// @dev Requires `token.setOperator(address(this), until)` from the player. The stake is only ever pulled
    ///      from msg.sender.
    function play(
        externalEuint64 encStake,
        bytes calldata inputProof,
        Level level,
        uint32 tiles,
        bool settleNow
    ) external nonReentrant whenNotPaused returns (uint256 roundId) {
        uint256 current = activeRound[msg.sender];
        if (current != 0) revert RoundAlreadyActive(current);
        if (settleNow && tiles == 0) revert QuickRoundNeedsTiles();
        if (tiles != 0) _checkTiles(level, 0, 0, tiles);

        euint64 requested = FHE.fromExternal(encStake, inputProof);

        roundId = nextRoundId++;
        Round storage r = _rounds[roundId];
        r.player = msg.sender;
        r.level = level;
        r.status = Status.ACTIVE;
        r.lastActionAt = uint64(block.timestamp);
        activeRound[msg.sender] = roundId;

        // Money path (differs between BlindMines and NaiveMines). Sets r.stake / r.locked.
        _openStake(r, requested);

        // Seal the board. ACL: this contract only. Never FHE.allow(board, ...).
        euint32 board = _newBoard(level);
        r.board = board;

        ebool alive = FHE.asEbool(true);
        FHE.allowThis(alive);
        FHE.allow(alive, msg.sender);
        r.alive = alive;

        emit RoundStarted(roundId, msg.sender, level, board, r.stake, settleNow);

        if (tiles != 0) _reveal(r, roundId, tiles);
        if (settleNow) _settle(r, roundId);
    }

    /// @notice Reveal one or more tiles (bitmask). One encrypted comparison, whatever the number of tiles.
    function reveal(uint256 roundId, uint32 tiles) external nonReentrant {
        Round storage r = _rounds[roundId];
        _requireStatus(r, Status.ACTIVE);
        if (msg.sender != r.player) revert NotPlayer();
        _reveal(r, roundId, tiles);
    }

    /// @notice Settle (cash out) the round. The player may settle any time; anyone may settle a round that has
    ///         been idle longer than IDLE_TIMEOUT. An idle round that is still alive is paid at its current
    ///         multiplier, so a keeper can never hurt the player.
    function settle(uint256 roundId) external nonReentrant {
        Round storage r = _rounds[roundId];
        _requireStatus(r, Status.ACTIVE);
        if (msg.sender != r.player) {
            uint256 idleAt = uint256(r.lastActionAt) + IDLE_TIMEOUT;
            if (block.timestamp <= idleAt) revert NotIdleYet(idleAt);
        }
        _settle(r, roundId);
    }

    /// @notice Make a settled round's board publicly decryptable. Anyone can call it, but only once more than
    ///         REVEAL_DELAY_BLOCKS (96) blocks have passed since settlement.
    /// @dev Zama reorg guidance: ACL/decryption grants reach the Gateway as soon as the block is included. If the
    ///      board were published right away and the settle block were reorged out, a round could come back as
    ///      ACTIVE with a board anyone can decrypt. Waiting more than 95 blocks makes that practically impossible.
    function publishBoard(uint256 roundId) external nonReentrant {
        Round storage r = _rounds[roundId];
        _requireStatus(r, Status.SETTLED);
        uint256 after_ = uint256(r.settledBlock) + REVEAL_DELAY_BLOCKS;
        if (block.number <= after_) revert RevealDelayNotElapsed(after_);
        FHE.makePubliclyDecryptable(r.board);
        r.status = Status.PUBLISHED;
        emit BoardPublished(roundId, r.board);
    }

    /// @notice Record the publicly decrypted board on-chain, verified against the Zama KMS signatures.
    /// @param abiEncodedClear `abi.encode(uint32 board)` as returned by the relayer's public decryption
    /// @param decryptionProof KMS decryption proof for exactly [board handle]
    /// @dev Replay-safe: the proof is bound to this round's board handle and the status gate allows one attest.
    function attestBoard(
        uint256 roundId,
        bytes calldata abiEncodedClear,
        bytes calldata decryptionProof
    ) external nonReentrant {
        Round storage r = _rounds[roundId];
        _requireStatus(r, Status.PUBLISHED);

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(r.board);
        FHE.checkSignatures(handles, abiEncodedClear, decryptionProof);

        uint32 b = abi.decode(abiEncodedClear, (uint32));
        r.boardClear = b;
        r.status = Status.ATTESTED;

        // Plaintext recompute of the round outcome, on-chain.
        bool won = (b & r.openedMask) == 0;
        uint8 mines = MinesMath.popcount(b & BOARD_MASK);
        uint256 m = MinesMath.multQ16(uint8(r.level), r.clicks);

        LevelStats storage s = _stats[r.level];
        s.rounds += 1;
        s.tiles += MinesMath.TILES;
        s.mines += mines;
        s.revealedTiles += r.clicks;
        s.revealedMines += MinesMath.popcount(b & r.openedMask);
        if (won) s.wins += 1;

        emit BoardAttested(roundId, b, won, mines, r.clicks, won ? m : 0);
    }

    // ──────────────────────────────────────────── owner ──────────────────────────────────────────────

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    // ──────────────────────────────────────────── views ──────────────────────────────────────────────

    function getRound(uint256 roundId) external view returns (Round memory) {
        return _rounds[roundId];
    }

    /// @return n numerator, d denominator of the safe-step ratio, kMax, maxMultQ16, and the mine probability
    ///         as 1/2^words
    function levelInfo(
        Level level
    ) external pure returns (uint256 n, uint256 d, uint8 kMax, uint256 maxMult, uint8 words) {
        (n, d, kMax, words) = MinesMath.params(uint8(level));
        maxMult = MinesMath.maxMultQ16(uint8(level));
    }

    function multQ16(Level level, uint256 k) external pure returns (uint256) {
        return MinesMath.multQ16(uint8(level), k);
    }

    function stats(Level level) external view returns (LevelStats memory) {
        return _stats[level];
    }

    function lastError(address player) external view returns (euint8) {
        return _lastError[player];
    }

    function pool() external view returns (euint64) {
        return _pool;
    }

    // ─────────────────────────────────────────── internals ───────────────────────────────────────────

    /// @dev Take the stake for round `r` from msg.sender. Must set r.stake and r.locked (with ACL).
    function _openStake(Round storage r, euint64 requested) internal virtual;

    /// @dev Compute and send the payout for round `r` at multiplier `m` (Q16). Must return the payout handle.
    function _closeStake(Round storage r, uint256 m) internal virtual returns (euint64 payout);

    function _newBoard(Level level) internal returns (euint32 board) {
        (, , , uint8 words) = MinesMath.params(uint8(level));
        board = MinesBoard.newBoard(words);
        FHE.allowThis(board); // the ONLY grant a board ever gets
    }

    function _reveal(Round storage r, uint256 roundId, uint32 tiles) internal {
        _checkTiles(r.level, r.openedMask, r.clicks, tiles);

        // Constant-cost bitmask reveal: one scalar AND + one scalar comparison for any number of tiles.
        ebool hit = FHE.ne(FHE.and(r.board, tiles), uint32(0));
        ebool alive = FHE.and(r.alive, FHE.not(hit));

        FHE.allowThis(hit);
        FHE.allow(hit, r.player);
        FHE.allowThis(alive);
        FHE.allow(alive, r.player);
        r.lastHit = hit;
        r.alive = alive;

        r.openedMask |= tiles;
        r.clicks += MinesMath.popcount(tiles);
        r.lastActionAt = uint64(block.timestamp);
        emit TilesRevealed(roundId, tiles, r.clicks, hit);
    }

    function _settle(Round storage r, uint256 roundId) internal {
        address player = r.player;
        uint256 m = MinesMath.multQ16(uint8(r.level), r.clicks);

        // Effects first.
        r.status = Status.SETTLED;
        r.settledBlock = uint64(block.number);
        activeRound[player] = 0;

        // Interaction: exactly one payout transfer, always (constant shape).
        euint64 payout = _closeStake(r, m);
        r.payout = payout;

        emit RoundSettled(roundId, player, r.clicks, r.openedMask, m, payout, msg.sender != player);
    }

    function _checkTiles(Level level, uint32 openedMask, uint8 clicks, uint32 tiles) internal pure {
        if (tiles == 0) revert NoTiles();
        if (tiles & ~BOARD_MASK != 0) revert TilesOutOfRange();
        if (tiles & openedMask != 0) revert TileAlreadyOpened();
        uint256 kMax = MinesMath.kMaxOf(uint8(level));
        uint256 total = uint256(clicks) + MinesMath.popcount(tiles);
        if (total > kMax) revert TooManyTiles(total, kMax);
    }

    function _requireStatus(Round storage r, Status expected) internal view {
        if (r.status != expected) revert WrongStatus(expected, r.status);
    }

    function _setPool(euint64 newPool) internal {
        _pool = newPool;
        FHE.allowThis(newPool);
        FHE.allow(newPool, owner());
    }

    function _setLastError(address player, euint8 code) internal {
        _lastError[player] = code;
        FHE.allowThis(code);
        FHE.allow(code, player);
    }

    error RenounceDisabled();

    /// @dev Renouncing would leave the pool ACL pointing at address(0) and strand house funds. Use transferOwnership.
    function renounceOwnership() public view override onlyOwner {
        revert RenounceDisabled();
    }

    /// @dev Keep the new owner able to user-decrypt the pool after an Ownable2Step handover.
    function _transferOwnership(address newOwner) internal virtual override {
        super._transferOwnership(newOwner);
        if (FHE.isInitialized(_pool) && newOwner != address(0)) FHE.allow(_pool, newOwner);
    }
}
