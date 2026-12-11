// SPDX-License-Identifier: BSD-3-Clause-Clear
// INTENTIONALLY VULNERABLE — deployed only to demonstrate ERC-7984 silent-zero failures. Do not reuse.
pragma solidity ^0.8.27;

import {FHE, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";

import {MinesCore} from "./MinesCore.sol";

/// @title NaiveMines — the same game with the money path a normal Solidity developer would write.
/// @notice Control contract for the Exploit Lab. Identical board, reveal, settlement, publication and
///         attestation logic (inherited from MinesCore). Only the money path differs, and it has three bugs:
///   BUG 1 (free bets): it records and pays on the *requested* stake and ignores the `transferred` handle that
///         `confidentialTransferFrom` returns. A short balance moves 0, but the round still pays as if fully funded.
///   BUG 2 (phantom payouts): no reservation. Wins are paid from the pool with `confidentialTransfer`; when the
///         pool is short the transfer silently moves 0 while the round shows as won.
///   BUG 3 (silent overflow): no clamp. requested * multiplier wraps modulo 2^64.
/// @dev On a normal ERC-20 chain, BUG 1 and BUG 2 could not happen: transferFrom/transfer would revert.
contract NaiveMines is MinesCore {
    constructor(IERC7984 token_, address owner_) MinesCore(token_, owner_) {}

    /// @notice Add liquidity (naive: credits the requested amount, like the rest of this contract).
    function fundPool(externalEuint64 encAmount, bytes calldata inputProof) external onlyOwner nonReentrant {
        euint64 requested = FHE.fromExternal(encAmount, inputProof);
        FHE.allowTransient(requested, address(token));
        token.confidentialTransferFrom(msg.sender, address(this), requested);
        _setPool(FHE.add(_pool, requested));
        emit PoolFunded(msg.sender, requested);
    }

    /// @notice Withdraw liquidity (naive: no cap, no escrow protection).
    function withdrawPool(externalEuint64 encAmount, bytes calldata inputProof) external onlyOwner nonReentrant {
        euint64 requested = FHE.fromExternal(encAmount, inputProof);
        _setPool(FHE.sub(_pool, requested));
        FHE.allowTransient(requested, address(token));
        token.confidentialTransfer(msg.sender, requested);
        emit PoolWithdrawn(msg.sender, requested);
    }

    function _openStake(Round storage r, euint64 requested) internal override {
        FHE.allowTransient(requested, address(token));
        // BUG 1: the returned `transferred` handle is ignored.
        token.confidentialTransferFrom(msg.sender, address(this), requested);

        FHE.allowThis(requested);
        FHE.allow(requested, r.player);
        r.stake = requested; // what was asked for, not what arrived

        euint64 zero = FHE.asEuint64(0);
        FHE.allowThis(zero);
        r.locked = zero; // BUG 2: nothing reserved for the win
    }

    function _closeStake(Round storage r, uint256 m) internal override returns (euint64 payout) {
        // BUG 3: no clamp — requested * m wraps modulo 2^64 for huge requests.
        euint64 gross = FHE.shr(FHE.mul(r.stake, uint64(m)), uint8(16));
        payout = FHE.select(r.alive, gross, FHE.asEuint64(0));

        // Naive bookkeeping: credit the stake, debit the payout (both may be fiction).
        _setPool(FHE.sub(FHE.add(_pool, r.stake), payout));

        FHE.allowThis(payout);
        FHE.allow(payout, r.player);
        FHE.allowTransient(payout, address(token));
        // BUG 2: if the contract's real balance is short, this silently transfers 0.
        token.confidentialTransfer(r.player, payout);
    }
}
