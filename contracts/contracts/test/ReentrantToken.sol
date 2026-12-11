// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

interface IGame {
    function play(externalEuint64, bytes calldata, uint8, uint32, bool) external returns (uint256);
    function reveal(uint256 roundId, uint32 tiles) external;
    function settle(uint256 roundId) external;
    function publishBoard(uint256 roundId) external;
    function attestBoard(uint256 roundId, bytes calldata, bytes calldata) external;
    function fundPool(externalEuint64, bytes calldata) external;
    function withdrawPool(externalEuint64, bytes calldata) external;
}

/// @notice TEST ONLY. A hostile "token" that re-enters the game during transfers. Used to prove that every
///         state-changing game entry point is protected by the reentrancy guard. It can also be made the game's
///         owner so that owner-only entry points reach the guard.
contract ReentrantToken is ZamaEthereumConfig {
    IGame public game;
    uint256 public targetRound;
    // 0 none, 1 settle, 2 reveal, 3 play, 4 publishBoard, 5 attestBoard, 6 fundPool, 7 withdrawPool
    uint8 public mode;

    function arm(IGame game_, uint256 roundId, uint8 mode_) external {
        game = game_;
        targetRound = roundId;
        mode = mode_;
    }

    function _reenter() internal {
        externalEuint64 none = externalEuint64.wrap(bytes32(0));
        if (mode == 1) game.settle(targetRound);
        else if (mode == 2) game.reveal(targetRound, 1);
        else if (mode == 3) game.play(none, "", 0, 0, false);
        else if (mode == 4) game.publishBoard(targetRound);
        else if (mode == 5) game.attestBoard(targetRound, "", "");
        else if (mode == 6) game.fundPool(none, "");
        else if (mode == 7) game.withdrawPool(none, "");
    }

    function confidentialTransferFrom(address, address, euint64 amount) external returns (euint64) {
        _reenter();
        return amount;
    }

    function confidentialTransfer(address, euint64 amount) external returns (euint64) {
        _reenter();
        return amount;
    }
}
