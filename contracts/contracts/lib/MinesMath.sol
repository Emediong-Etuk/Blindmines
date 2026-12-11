// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

/// @title MinesMath — plaintext rules of Blind Mines (odds, multipliers, bitmasks).
/// @notice Everything here is public and immutable. Encrypted values never enter this library.
///
/// Board: 5x5 = 25 tiles, bit i (0..24) set = tile i is a mine. Each tile is independently a mine with
/// probability p = 1/2^n, built by AND-ing n independent uniform 32-bit words (no modulo, no bias).
///
/// | Level   | p   | words ANDed | safe-step ratio n/d | kMax | max multiplier |
/// |---------|-----|-------------|---------------------|------|----------------|
/// | CALM    | 1/8 | 3           | 8/7                 | 25   | 27.8891x       |
/// | CLASSIC | 1/4 | 2           | 4/3                 | 16   | 98.7768x       |
/// | WILD    | 1/2 | 1           | 2/1                 | 6    | 63.3600x       |
///
/// Multiplier after k >= 1 safe reveals, Q16 fixed point (1.0x = 65536):
///     multQ16(k) = floor(99 * 65536 * n^k / (100 * d^k)),   multQ16(0) = 65536.
/// Survival probability after k reveals is (d/n)^k, so RTP(k) = multQ16(k)/65536 * (d/n)^k <= 0.99
/// for every k (floor rounding makes it slightly lower).
library MinesMath {
    uint32 internal constant BOARD_MASK = 0x1FFFFFF; // 25 low bits
    uint8 internal constant TILES = 25;
    uint256 internal constant ONE_Q16 = 65536;

    error InvalidLevel();

    /// @return n numerator of the per-safe-reveal multiplier step
    /// @return d denominator of the per-safe-reveal multiplier step
    /// @return kMax maximum number of tiles that may be revealed in one round
    /// @return words number of random 32-bit words AND-ed to build the board (p = 1/2^words)
    function params(uint8 level) internal pure returns (uint256 n, uint256 d, uint8 kMax, uint8 words) {
        if (level == 0) return (8, 7, 25, 3); // CALM, p = 1/8
        if (level == 1) return (4, 3, 16, 2); // CLASSIC, p = 1/4
        if (level == 2) return (2, 1, 6, 1); // WILD, p = 1/2
        revert InvalidLevel();
    }

    /// @notice Q16 payout multiplier after `k` safe reveals. Reverts if k > kMax(level).
    function multQ16(uint8 level, uint256 k) internal pure returns (uint256) {
        (uint256 n, uint256 d, uint8 kMax, ) = params(level);
        require(k <= kMax, "k > kMax");
        if (k == 0) return ONE_Q16;
        // Max intermediate: 99 * 2^16 * 8^25 ~ 2^88 — far below 2^256.
        return (99 * ONE_Q16 * (n ** k)) / (100 * (d ** k));
    }

    function maxMultQ16(uint8 level) internal pure returns (uint256) {
        (, , uint8 kMax, ) = params(level);
        return multQ16(level, kMax);
    }

    function kMaxOf(uint8 level) internal pure returns (uint8 kMax) {
        (, , kMax, ) = params(level);
    }

    /// @notice Number of set bits (SWAR popcount).
    function popcount(uint32 x) internal pure returns (uint8) {
        unchecked {
            x = x - ((x >> 1) & 0x55555555);
            x = (x & 0x33333333) + ((x >> 2) & 0x33333333);
            x = (x + (x >> 4)) & 0x0F0F0F0F;
            return uint8((x * 0x01010101) >> 24);
        }
    }
}
