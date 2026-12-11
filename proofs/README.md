# proofs/

Every number in the README, the site and the videos comes from a file in this folder, and every file here was written
by a script in the repo. Nothing is typed in by hand.

| File | Network | Written by |
|---|---|---|
| `token-probe.json` | Sepolia (read-only) | `pnpm --filter @blind-mines/contracts probe:token` |
| `test-run-local.txt` | Hardhat FHEVM **mock** | `pnpm test` (output captured) |
| `coverage.md`, `coverage-summary.json` | Hardhat FHEVM **mock** | `hardhat coverage` + `node scripts/coverage-summary.mjs` |
| `slither.txt` | static | `contracts/scripts/slither.sh --fail-high` |
| `hcu.md`, `hcu.json` | Hardhat FHEVM **mock** (+ Sepolia section once `sepolia-runs.jsonl` exists) | `pnpm hcu` |
| `deployments.json` | Sepolia | `pnpm deploy:sepolia` |
| `sepolia-runs.jsonl` | Sepolia | every scripted tx (txlog) |
| `exploit-results.json` | Sepolia | `pnpm exploit` |
| `audit-report.{json,md}` | Sepolia | `pnpm verify` |
| `stats.{json,md}` | Sepolia | `pnpm stats` |
| `latency.md`, `latency-samples.jsonl` | Sepolia | `pnpm latency`, `pnpm sepolia:e2e` |
| `keeper-runs.jsonl` | Sepolia | `pnpm keeper` / GitHub Actions |
| `local/*` | **MOCK** (`hardhat node` on localhost) | the same scripts with `--network localhost`. These are dry runs that prove the scripts work. They are **not** Sepolia evidence. |
