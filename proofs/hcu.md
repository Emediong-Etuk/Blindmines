# Blind Mines — HCU & gas per function

Measured 2026-12-11T09:52:21.996Z with `pnpm hcu` in the FHEVM Hardhat mock (`fhevm.computeTransactionHCU`, exact per-op accounting incl. the ERC-7984 token's own FHE ops).
Per-transaction limits (Zama docs, HCU page): **20,000,000 global**, **5,000,000 sequential depth**. Gas is mock gas (Hardhat), indicative of Sepolia.

| Function | Variant | HCU (global) | % of 20M | HCU depth | % of 5M | gas |
|---|---|---:|---:|---:|---:|---:|
| `play` | CALM, Classic mode (no tiles), funded | 2,721,256 | 13.6% | 1,403,000 | 28.1% | 1,447,604 |
| `reveal` | CALM, 1 tile | 140,002 | 0.7% | 140,002 | 2.8% | 229,364 |
| `reveal` | CALM, 10 tiles in one call | 140,002 | 0.7% | 140,002 | 2.8% | 212,276 |
| `settle` | CALM, cash-out | 1,526,064 | 7.6% | 823,000 | 16.5% | 556,075 |
| `play (Quick)` | CALM, kMax=25 tiles, 1 tx | 4,387,322 | 21.9% | 1,857,000 | 37.1% | 2,024,374 |
| `play (Quick)` | CALM, 1 tile, 1 tx | 4,387,322 | 21.9% | 1,857,000 | 37.1% | 1,987,362 |
| `play` | CLASSIC, Classic mode (no tiles), funded | 2,665,256 | 13.3% | 1,403,000 | 28.1% | 1,353,903 |
| `reveal` | CLASSIC, 1 tile | 140,002 | 0.7% | 140,002 | 2.8% | 229,393 |
| `reveal` | CLASSIC, 10 tiles in one call | 140,002 | 0.7% | 140,002 | 2.8% | 212,305 |
| `settle` | CLASSIC, cash-out | 1,526,064 | 7.6% | 823,000 | 16.5% | 556,104 |
| `play (Quick)` | CLASSIC, kMax=16 tiles, 1 tx | 4,331,322 | 21.7% | 1,857,000 | 37.1% | 1,967,771 |
| `play (Quick)` | CLASSIC, 1 tile, 1 tx | 4,331,322 | 21.7% | 1,857,000 | 37.1% | 1,967,759 |
| `play` | WILD, Classic mode (no tiles), funded | 2,609,256 | 13.0% | 1,403,000 | 28.1% | 1,333,956 |
| `reveal` | WILD, 1 tile | 140,002 | 0.7% | 140,002 | 2.8% | 229,422 |
| `reveal` | WILD, 5 tiles in one call | 140,002 | 0.7% | 140,002 | 2.8% | 212,322 |
| `settle` | WILD, cash-out | 1,526,064 | 7.6% | 823,000 | 16.5% | 555,876 |
| `play (Quick)` | WILD, kMax=6 tiles, 1 tx | 4,275,322 | 21.4% | 1,857,000 | 37.1% | 1,947,631 |
| `play (Quick)` | WILD, 1 tile, 1 tx | 4,275,322 | 21.4% | 1,857,000 | 37.1% | 1,947,631 |
| `play` | unfunded (silent zero → refund 0) | 2,609,256 | 13.0% | 1,403,000 | 28.1% | 1,370,944 |
| `play` | over-cap (refunded) | 2,609,256 | 13.0% | 1,403,000 | 28.1% | 1,370,944 |
| `settle` | cancel at k=0 | 1,526,064 | 7.6% | 823,000 | 16.5% | 555,166 |
| `settle` | after a mine (payout 0) | 1,526,064 | 7.6% | 823,000 | 16.5% | 555,876 |
| `publishBoard` |  | 0 | 0.0% | 0 | 0.0% | 71,107 |
| `attestBoard` | checkSignatures + stats | 0 | 0.0% | 0 | 0.0% | 149,991 |
| `withdrawPool` |  | 952,064 | 4.8% | 573,000 | 11.5% | 530,741 |
| `fundPool` |  | 748,032 | 3.7% | 369,000 | 7.4% | 477,815 |

**Constant-cost reveal:** `reveal` costs the same HCU for 1 tile and for 10 tiles (one scalar AND + one scalar comparison on the bitmask).
**Quick round fits in one transaction** at every level, including kMax tiles; the 2-tx fallback in the build prompt is not needed.
