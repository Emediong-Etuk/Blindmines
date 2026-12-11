// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {MinesMath} from "../lib/MinesMath.sol";

/// @notice TEST ONLY. Exposes MinesMath internals.
contract MinesMathHarness {
    function popcount(uint32 x) external pure returns (uint8) {
        return MinesMath.popcount(x);
    }

    function params(uint8 level) external pure returns (uint256, uint256, uint8, uint8) {
        return MinesMath.params(level);
    }

    function multQ16(uint8 level, uint256 k) external pure returns (uint256) {
        return MinesMath.multQ16(level, k);
    }
}
