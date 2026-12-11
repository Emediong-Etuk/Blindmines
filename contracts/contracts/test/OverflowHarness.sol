// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @notice TEST ONLY. Shows why BlindMines clamps before multiplying: FHE integer arithmetic wraps modulo 2^64.
contract OverflowHarness is ZamaEthereumConfig {
    euint64 public unclamped;
    euint64 public clamped;

    function run(externalEuint64 enc, bytes calldata proof, uint64 multQ16, uint64 cap) external {
        euint64 x = FHE.fromExternal(enc, proof);
        unclamped = FHE.shr(FHE.mul(x, multQ16), uint8(16));
        euint64 s = FHE.select(FHE.le(x, cap), x, FHE.asEuint64(0));
        clamped = FHE.shr(FHE.mul(s, multQ16), uint8(16));
        FHE.allowThis(unclamped);
        FHE.allow(unclamped, msg.sender);
        FHE.allowThis(clamped);
        FHE.allow(clamped, msg.sender);
    }
}
