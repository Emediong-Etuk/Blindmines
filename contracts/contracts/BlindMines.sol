// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, ebool, euint8, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";

import {MinesCore} from "./MinesCore.sol";
import {MinesMath} from "./lib/MinesMath.sol";

/// @title Blind Mines — "Nobody knows where the mines are. Not you. Not us. Not the chain."
/// @notice A 5x5 Mines game on the Zama Protocol. Stakes, payouts, balances and the house pool are encrypted
///         forever; the board is encrypted with no ACL grant to anyone while the round is live.
///
/// Why the money path looks the way it does — ERC-7984 silent zero:
///   An ERC-7984 transfer that exceeds the sender's balance does NOT revert. It succeeds and moves 0
///   (OZ `_update`: transferred = select(success, amount, 0)). A contract cannot branch on encrypted values, so:
///   1. Free bets: paying on the stake that was *requested* lets a wallet holding 0.000001 cUSDT "bet" 100 cUSDT.
///      → We account only with `sent`, the handle of what actually moved.
///   2. Phantom payouts: paying a win from a pool that is too small silently sends 0.
///      → We reserve the round's max net win from the pool at bet time, or refund the bet in the same tx.
///   3. Silent overflow: FHE arithmetic wraps. stake * multiplier on an unbounded stake can wrap to a tiny number.
///      → We clamp the stake to MAX_STAKE before any multiplication.
///
/// Constant shape: every `play` performs exactly one pull and one refund transfer (the refund may be 0), and every
/// settle performs exactly one payout transfer (may be 0). Gas and events do not depend on encrypted values.
contract BlindMines is MinesCore {
    /// @notice 100 cUSDT (6 decimals — checked on Sepolia: cUSDTMock.decimals() == 6, see proofs/token-probe.json).
    uint64 public constant MAX_STAKE = 100 * 10 ** 6;

    uint8 internal constant ERR_OK = 0;
    uint8 internal constant ERR_INSUFFICIENT_FUNDS = 1;
    uint8 internal constant ERR_OVER_CAP = 2;
    uint8 internal constant ERR_HOUSE_LIMIT = 3;

    constructor(IERC7984 token_, address owner_) MinesCore(token_, owner_) {}

    // ──────────────────────────────────────────── owner ──────────────────────────────────────────────

    /// @notice Add liquidity. Pulls from the owner (owner must have set this contract as operator).
    function fundPool(externalEuint64 encAmount, bytes calldata inputProof) external onlyOwner nonReentrant {
        euint64 requested = FHE.fromExternal(encAmount, inputProof);
        FHE.allowTransient(requested, address(token));
        euint64 sent = token.confidentialTransferFrom(msg.sender, address(this), requested);
        _setPool(FHE.add(_pool, sent));
        emit PoolFunded(msg.sender, sent);
    }

    /// @notice Withdraw free liquidity. Capped by the free pool: escrow (stakes + reserved wins) is untouchable.
    ///         Asking for more than the free pool sends 0.
    function withdrawPool(externalEuint64 encAmount, bytes calldata inputProof) external onlyOwner nonReentrant {
        euint64 requested = FHE.fromExternal(encAmount, inputProof);
        euint64 w = FHE.select(FHE.le(requested, _pool), requested, FHE.asEuint64(0));
        _setPool(FHE.sub(_pool, w));
        FHE.allowThis(w);
        FHE.allowTransient(w, address(token));
        token.confidentialTransfer(msg.sender, w);
        emit PoolWithdrawn(msg.sender, w);
    }

    // ─────────────────────────────────────────── money path ──────────────────────────────────────────

    function _openStake(Round storage r, euint64 requested) internal override {
        euint64 zero = FHE.asEuint64(0);

        // 1. Pull from msg.sender only. `sent` is what actually moved (0 if the balance was short).
        FHE.allowTransient(requested, address(token));
        euint64 sent = token.confidentialTransferFrom(msg.sender, address(this), requested);
        FHE.allowThis(sent);

        // 2. Validate what we received — never what was requested (free-bet fix).
        ebool funded = FHE.gt(sent, uint64(0));
        ebool withinCap = FHE.le(sent, MAX_STAKE);

        // 3. Clamp before multiplying (silent-overflow fix). s <= 1e8, so s * (maxMult - 1.0) < 2^50.
        euint64 s = FHE.select(withinCap, sent, zero);

        // 4. Reserve the max net win from the free pool (phantom-payout fix).
        uint64 maxNetQ16 = uint64(MinesMath.maxMultQ16(uint8(r.level)) - MinesMath.ONE_Q16);
        euint64 netLiab = FHE.shr(FHE.mul(s, maxNetQ16), uint8(16));
        ebool covered = FHE.le(netLiab, _pool);

        ebool ok = FHE.and(funded, FHE.and(withinCap, covered));
        euint64 stake = FHE.select(ok, s, zero);
        euint64 locked = FHE.select(ok, netLiab, zero);
        _setPool(FHE.sub(_pool, locked)); // locked <= pool whenever ok, else 0

        FHE.allowThis(stake);
        FHE.allow(stake, r.player);
        FHE.allowThis(locked);
        r.stake = stake;
        r.locked = locked;

        // 5. Refund anything not accepted, in the same tx. Always executed (constant shape).
        euint64 refund = FHE.select(ok, zero, sent);
        FHE.allowThis(refund);
        FHE.allowTransient(refund, address(token));
        token.confidentialTransfer(r.player, refund);

        // 6. Encrypted error code (docs' error-handling pattern): first failing check wins.
        euint8 code = FHE.select(
            funded,
            FHE.select(
                withinCap,
                FHE.select(covered, FHE.asEuint8(ERR_OK), FHE.asEuint8(ERR_HOUSE_LIMIT)),
                FHE.asEuint8(ERR_OVER_CAP)
            ),
            FHE.asEuint8(ERR_INSUFFICIENT_FUNDS)
        );
        _setLastError(r.player, code);
    }

    /// @dev Escrow invariant: payout <= stake + locked, always.
    ///      Let s = stake, M = maxMultQ16, m <= M the current multiplier, ONE = 65536.
    ///      locked = floor(s * (M - ONE) / ONE). Since s is an integer,
    ///      floor(s * M / ONE) = s + floor(s * (M - ONE) / ONE) = s + locked.
    ///      And floor(s * m / ONE) <= floor(s * M / ONE). Hence gross <= stake + locked, and the
    ///      pool update below never underflows: pool' = pool + stake + locked - payout >= pool.
    function _closeStake(Round storage r, uint256 m) internal override returns (euint64 payout) {
        euint64 gross = FHE.shr(FHE.mul(r.stake, uint64(m)), uint8(16));
        payout = FHE.select(r.alive, gross, FHE.asEuint64(0));
        _setPool(FHE.sub(FHE.add(_pool, FHE.add(r.stake, r.locked)), payout));

        FHE.allowThis(payout);
        FHE.allow(payout, r.player);
        FHE.allowTransient(payout, address(token));
        token.confidentialTransfer(r.player, payout);
    }
}
