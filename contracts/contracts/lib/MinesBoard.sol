// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import {FHE, euint32} from "@fhevm/solidity/lib/FHE.sol";

import {MinesMath} from "./MinesMath.sol";

/// @title MinesBoard — encrypted board generation.
/// @notice AND of `words` independent uniform 32-bit words, masked to 25 bits. Each tile is a mine with probability
///         exactly 1/2^words, independently of every other tile. Power-of-two odds: no modulo, no bias.
/// @dev The returned handle carries no ACL grant. The caller decides who may use it (MinesCore: allowThis only).
library MinesBoard {
    function newBoard(uint8 words) internal returns (euint32 board) {
        board = FHE.randEuint32();
        for (uint8 i = 1; i < words; ++i) {
            board = FHE.and(board, FHE.randEuint32());
        }
        board = FHE.and(board, MinesMath.BOARD_MASK);
    }
}
