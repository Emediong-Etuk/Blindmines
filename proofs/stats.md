# Blind Mines — fairness statistics (sepolia)

Generated 2026-12-11T19:35:22.714Z by `pnpm stats` over **144 attested boards** (no wallet).

## Mine rate per level (all 25 tiles of every attested board)

| Level | advertised p | boards | tiles | mines | observed | 95% Wilson CI | p inside CI? |
|---|---|---|---|---|---|---|---|
| CALM | 0.125 | 34 | 850 | 104 | 12.24% | 10.20% – 14.61% | yes |
| CLASSIC | 0.25 | 32 | 800 | 233 | 29.13% | 26.08% – 32.37% | **no** |
| WILD | 0.5 | 78 | 1950 | 991 | 50.82% | 48.60% – 53.04% | yes |

## Per-tile uniformity (chi-square, 24 dof)

| Level | boards | χ² | p-value | verdict (α = 0.01) |
|---|---|---|---|---|
| CALM | 34 | 24.37 | 0.441 | consistent with uniform |
| CLASSIC | 32 | 40.63 | 0.018 | consistent with uniform |
| WILD | 78 | 13.79 | 0.951 | consistent with uniform |

## Survival per number of revealed tiles

| Level | k | rounds | wins | observed | 95% CI | expected (1-p)^k | inside? |
|---|---|---|---|---|---|---|---|
| CALM | 1 | 9 | 8 | 88.89% | 56.50% – 98.01% | 87.50% | yes |
| CALM | 2 | 7 | 4 | 57.14% | 25.05% – 84.18% | 76.56% | yes |
| CALM | 3 | 4 | 0 | 0.00% | 0.00% – 48.99% | 66.99% | no |
| CALM | 4 | 3 | 2 | 66.67% | 20.77% – 93.85% | 58.62% | yes |
| CALM | 5 | 4 | 0 | 0.00% | 0.00% – 48.99% | 51.29% | no |
| CALM | 6 | 1 | 1 | 100.00% | 20.65% – 100.00% | 44.88% | yes |
| CALM | 7 | 2 | 2 | 100.00% | 34.24% – 100.00% | 39.27% | yes |
| CALM | 8 | 3 | 1 | 33.33% | 6.15% – 79.23% | 34.36% | yes |
| CLASSIC | 1 | 5 | 2 | 40.00% | 11.76% – 76.93% | 75.00% | yes |
| CLASSIC | 2 | 3 | 2 | 66.67% | 20.77% – 93.85% | 56.25% | yes |
| CLASSIC | 3 | 9 | 2 | 22.22% | 6.32% – 54.74% | 42.19% | yes |
| CLASSIC | 4 | 3 | 0 | 0.00% | 0.00% – 56.15% | 31.64% | yes |
| CLASSIC | 5 | 5 | 1 | 20.00% | 3.62% – 62.45% | 23.73% | yes |
| CLASSIC | 6 | 1 | 0 | 0.00% | 0.00% – 79.35% | 17.80% | yes |
| CLASSIC | 7 | 3 | 1 | 33.33% | 6.15% – 79.23% | 13.35% | yes |
| CLASSIC | 8 | 2 | 0 | 0.00% | 0.00% – 65.76% | 10.01% | yes |
| WILD | 1 | 58 | 34 | 58.62% | 45.80% – 70.37% | 50.00% | yes |
| WILD | 2 | 5 | 2 | 40.00% | 11.76% – 76.93% | 25.00% | yes |
| WILD | 4 | 1 | 0 | 0.00% | 0.00% – 79.35% | 6.25% | yes |
| WILD | 5 | 2 | 0 | 0.00% | 0.00% – 65.76% | 3.13% | yes |
| WILD | 6 | 2 | 0 | 0.00% | 0.00% – 65.76% | 1.56% | yes |

Small samples give wide intervals; a "no" in an individual (level, k) cell is expected occasionally (5% per cell at 95%).
