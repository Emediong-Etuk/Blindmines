// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, euint32} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

import {MinesBoard} from "../lib/MinesBoard.sol";

/// @notice TEST ONLY. Generates many boards with the production MinesBoard code for statistical tests.
contract BoardHarness is ZamaEthereumConfig {
    euint32[] public boards;

    function generate(uint8 words, uint256 count) external {
        for (uint256 i = 0; i < count; ++i) {
            euint32 b = MinesBoard.newBoard(words);
            FHE.allowThis(b);
            boards.push(b);
        }
    }

    function boardsLength() external view returns (uint256) {
        return boards.length;
    }
}
