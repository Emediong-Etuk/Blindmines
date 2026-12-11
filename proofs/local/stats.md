# Blind Mines — fairness statistics (localhost-mock)

Generated 2026-12-11T09:51:49.463Z by `pnpm stats` over **71 attested boards** (no wallet).

## Mine rate per level (all 25 tiles of every attested board)

| Level | advertised p | boards | tiles | mines | observed | 95% Wilson CI | p inside CI? |
|---|---|---|---|---|---|---|---|
| CALM | 0.125 | 23 | 575 | 75 | 13.04% | 10.53% – 16.04% | yes |
| CLASSIC | 0.25 | 24 | 600 | 146 | 24.33% | 21.07% – 27.92% | yes |
| WILD | 0.5 | 24 | 600 | 293 | 48.83% | 44.85% – 52.83% | yes |

## Per-tile uniformity (chi-square, 24 dof)

| Level | boards | χ² | p-value | verdict (α = 0.01) |
|---|---|---|---|---|
| CALM | 23 | 17.53 | 0.826 | consistent with uniform |
| CLASSIC | 24 | 25.67 | 0.370 | consistent with uniform |
| WILD | 24 | 10.92 | 0.989 | consistent with uniform |

## Survival per number of revealed tiles

| Level | k | rounds | wins | observed | 95% CI | expected (1-p)^k | inside? |
|---|---|---|---|---|---|---|---|
| CALM | 1 | 13 | 8 | 61.54% | 35.52% – 82.29% | 87.50% | no |
| CALM | 2 | 1 | 1 | 100.00% | 20.65% – 100.00% | 76.56% | yes |
| CALM | 3 | 2 | 2 | 100.00% | 34.24% – 100.00% | 66.99% | yes |
| CALM | 4 | 3 | 2 | 66.67% | 20.77% – 93.85% | 58.62% | yes |
| CALM | 5 | 3 | 2 | 66.67% | 20.77% – 93.85% | 51.29% | yes |
| CALM | 6 | 1 | 1 | 100.00% | 20.65% – 100.00% | 44.88% | yes |
| CLASSIC | 1 | 2 | 1 | 50.00% | 9.45% – 90.55% | 75.00% | yes |
| CLASSIC | 2 | 8 | 3 | 37.50% | 13.68% – 69.43% | 56.25% | yes |
| CLASSIC | 3 | 3 | 1 | 33.33% | 6.15% – 79.23% | 42.19% | yes |
| CLASSIC | 5 | 4 | 1 | 25.00% | 4.56% – 69.94% | 23.73% | yes |
| CLASSIC | 6 | 5 | 1 | 20.00% | 3.62% – 62.45% | 17.80% | yes |
| CLASSIC | 7 | 1 | 0 | 0.00% | 0.00% – 79.35% | 13.35% | yes |
| CLASSIC | 8 | 1 | 0 | 0.00% | 0.00% – 79.35% | 10.01% | yes |
| WILD | 1 | 11 | 6 | 54.55% | 28.01% – 78.73% | 50.00% | yes |
| WILD | 2 | 1 | 0 | 0.00% | 0.00% – 79.35% | 25.00% | yes |
| WILD | 4 | 2 | 0 | 0.00% | 0.00% – 65.76% | 6.25% | yes |
| WILD | 5 | 2 | 1 | 50.00% | 9.45% – 90.55% | 3.13% | no |
| WILD | 6 | 1 | 0 | 0.00% | 0.00% – 79.35% | 1.56% | yes |

Small samples give wide intervals; a "no" in an individual (level, k) cell is expected occasionally (5% per cell at 95%).
