// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice TEST ONLY. Mirrors Sepolia's USDTMock: 6 decimals, public mint capped at 1,000,000 tokens per call.
contract MockUSDT is ERC20 {
    uint256 public constant MAX_MINT = 1_000_000 * 10 ** 6;

    constructor() ERC20("USDT (Mock)", "USDTMock") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        require(amount <= MAX_MINT, "mint cap");
        _mint(to, amount);
    }
}
