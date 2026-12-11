# Solidity coverage (Hardhat FHEVM mock)

Generated 2026-12-11T10:39:32.032Z by `RAND_BOARDS=50 SOLIDITY_COVERAGE=true npx hardhat coverage` then `node scripts/coverage-summary.mjs` (50 random boards per level, to keep the statistics suite short under instrumentation). Test-only harnesses and mocks are excluded.

| Contract | Lines | Branches | Functions |
|---|---|---|---|
| `BlindMines.sol` | 100.0% (44/44) | 100.0% (8/8) | 100.0% (5/5) |
| `lib/MinesBoard.sol` | 100.0% (4/4) | n/a | 100.0% (1/1) |
| `lib/MinesMath.sol` | 100.0% (16/16) | 100.0% (10/10) | 100.0% (5/5) |
| `MinesCore.sol` | 100.0% (109/109) | 100.0% (50/50) | 100.0% (23/23) |
| `NaiveMines.sol` | 100.0% (25/25) | 50.0% (4/8) | 100.0% (5/5) |

`NaiveMines.sol` is the intentionally vulnerable control; its uncovered branches are the revert sides of the `onlyOwner` and `nonReentrant` modifiers on `fundPool`/`withdrawPool` (the same modifiers are fully covered on `BlindMines`).
