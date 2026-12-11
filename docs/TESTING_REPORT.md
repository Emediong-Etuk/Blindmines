# Blind Mines — Testing report

Every number below comes from a file in [`/proofs`](../proofs), and every one of those files was written by a script
in this repository. Numbers labelled **MOCK** come from the FHEVM Hardhat mock (or `hardhat node` on localhost): they
prove the code paths and scripts, not Sepolia behaviour. Everything else was measured on Ethereum Sepolia against the
deployed contracts in [`proofs/deployments.json`](../proofs/deployments.json).

Status as of 2026-12-11.

## 1. Summary

| Suite | Where | Tests | Result | Duration | Evidence |
|---|---|---:|---|---|---|
| Contracts: lifecycle, access control, confidentiality | Hardhat FHEVM mock | 23 | pass | — | `proofs/test-run-local.txt` |
| Contracts: silent-zero defences and money flows | Hardhat FHEVM mock | 24 | pass | — | same |
| Contracts: invariant fuzz (520 random actions, 10 players) | Hardhat FHEVM mock | 1 | pass | 23 s | same |
| Contracts: MinesMath (odds, multipliers, bitmasks) | Hardhat FHEVM mock | 15 | pass | — | same |
| Contracts: NaiveMines control vs BlindMines (exploits) | Hardhat FHEVM mock | 5 | pass | — | same |
| Contracts: randomness, 10,000 boards per level | Hardhat FHEVM mock | 3 | pass | 156 s | same |
| **Contracts total** | | **71** | **71 pass, 0 fail** | **3 min** | same |
| Shared rules and audit library (Vitest) | Node | 18 | pass | 0.2 s | `shared/test/*` |
| Web unit tests (Vitest): tiles, errors, relayer proxy, budget | Node | 14 | pass | 0.5 s | `web/test/*` |
| Load & abuse on `/api/onboard` (Vitest, sponsor mocked): bursts, per-IP cap, daily budget, kill switch, fail-closed, retry | Node | 7 | pass | 0.4 s | `web/test/onboard-abuse.test.ts` |
| Web E2E + axe (Playwright), desktop and Pixel 7 | local production build | 38 | pass | 58 s | `web/e2e/*` |
| ACL guard: no `FHE.allow*` on a board handle | static | 1 | pass | — | `contracts/scripts/check-no-board-allow.mjs` |
| Slither 0.11.3 | static | 74 results | 0 High (dispositions in §7) | — | `proofs/slither.txt` |
| solhint | static | — | 0 errors, 97 warnings | — | `pnpm lint:sol` |
| Exploit replay (Naive vs Blind) | Sepolia | 20 + 20 unfunded bets, 2 honest winners, 1 uncovered bet | done | ~55 min | §3 |
| Sepolia end-to-end (`sepolia:e2e`): 10 players at once, 64 rounds covering Quick, Classic cash-out, cancel, play-until-mine, idle (settled by the keeper after 30 min), unfunded and over-cap bets, then the keeper publishes and attests every board | Sepolia | 64 rounds | **64 pass, 0 fail** | 15.4 min play + keeper | `proofs/sepolia-e2e.txt`, `proofs/sepolia-runs.jsonl` |
| `pnpm verify` (no wallet): every round re-checked from chain data and the relayer | Sepolia | 144 rounds | **144 PASS, 0 PENDING, 0 FAIL** | 6 min 54 s | `proofs/audit-report.{json,md}` |
| `pnpm stats`: mine rates, per-tile χ², survival per k over attested boards | Sepolia | 144 boards | 2 of 3 mine-rate intervals contain p (see §6) | 41 s | `proofs/stats.{json,md}` |
| Browser test of a real guest round from the landing page (reload during funding, CALM Quick round, win paid) | Sepolia, local dev server | 1 | pass | 54 s | §8 #32 |
| Lighthouse, 6 pages × mobile and desktop, median of 3 | local production build | 12 | see §10 | — | `proofs/lighthouse.{json,md}` |

CI (`.github/workflows/ci.yml`) runs the ACL guard, solhint, compile, the contract tests (2,000 random boards per level
to keep CI short), Slither, the shared and web unit tests, typecheck, lint, the production build, the client-bundle
secret scan and the Playwright suite on every push.

## 2. Coverage

From `proofs/coverage.md` (`solidity-coverage`; test harnesses and mocks excluded). Target: ≥ 95 % lines and ≥ 90 %
branches on `BlindMines.sol`.

| Contract | Lines | Branches | Functions |
|---|---|---|---|
| `BlindMines.sol` | 100.0 % (44/44) | 100.0 % (8/8) | 100.0 % (5/5) |
| `MinesCore.sol` (shared base: rounds, reveal, settle, publish, attest) | 100.0 % (109/109) | 100.0 % (50/50) | 100.0 % (23/23) |
| `lib/MinesMath.sol` | 100.0 % (16/16) | 100.0 % (10/10) | 100.0 % (5/5) |
| `lib/MinesBoard.sol` | 100.0 % (4/4) | n/a | 100.0 % (1/1) |
| `NaiveMines.sol` (intentionally vulnerable control) | 100.0 % (25/25) | 50.0 % (4/8) | 100.0 % (5/5) |

The four uncovered `NaiveMines` branches are the revert sides of the `onlyOwner` and `nonReentrant` modifiers on its
`fundPool`/`withdrawPool`. The same modifiers are fully covered on `BlindMines`.

## 3. Thesis results: the ERC-7984 silent-zero exploit, Naive vs Blind

**Sepolia**, from `proofs/exploit-results.json` and `proofs/exploit-loot-total.json` (`pnpm exploit`, targeting only
the two contracts in `proofs/deployments.json`; every transaction is in `proofs/sepolia-runs.jsonl`).

The attacker wallet holds **0.000001 cUSDT** and requests 100 cUSDT per bet (WILD, one tile, Quick round). After each
win it forwards everything above 1 unit to a separate loot wallet, so every bet is genuinely unfunded.

| Final run, 20 unfunded bets per game | NaiveMines | BlindMines |
|---|---:|---:|
| Rounds that "won" | 9 | 8 |
| Wins actually paid to the attacker | 1 (197.999572 cUSDT) | **0** |
| Wins promised but paid 0 because the pool was already drained ("phantom") | 8 | 0 |
| Attacker net, this run | +197.999572 | **0** |

**Cumulative attacker loot on NaiveMines: 1,979.99572 cUSDT** from 10 paid wins of 197.999572 each, which is
essentially Naive's whole 2,000 cUSDT pool. This total is the loot wallet's balance, read by user decryption, over all
exploit runs with the same wallets. Two earlier runs were stopped part-way: one by a stale RPC read (fixed, see §8 #13),
one by a 30-minute job limit. That is why the final run found the pool almost empty, and why most of its Naive "wins"
were phantoms.

Part B, honest players after the drain (owner sweeps Naive's remaining real balance first):

| Honest player, 10 cUSDT bet, wins at 3.96× | NaiveMines | BlindMines |
|---|---:|---:|
| Promised payout | 39.599914 | 39.599914 |
| Balance change | **−10** (stake taken, payout silently 0) | **+29.599914** (paid in full) |
| Transaction | [round 46](https://sepolia.etherscan.io/tx/0x7b3359108bf7f5f610a977646df8bf71e400d84c5654a0cc238cf929057ad81a) | [round 49](https://sepolia.etherscan.io/tx/0x27bc23bf21fb552d7f82111a95b99a06f56bd473a98ee78534f7eb8b9180303b) |

- **Uncovered bet on BlindMines** ([tx](https://sepolia.etherscan.io/tx/0xebe536227df2ab30788fb2881ae9fd033106ffdeeeae336b448723c1da410ef4)):
  free pool temporarily 500 cUSDT, 10 cUSDT on CLASSIC needs 977.77 reserved. Accepted stake 0, balance change 0 in
  the same transaction, `lastError = 3`. The pool was restored afterwards (4,999,990.400086 cUSDT after all runs,
  read via `scripts/pool-status.ts`: 5,000,000 minus 9.599914 net paid to real winners).
- **A third naive failure:** after the drain, NaiveMines' own pool bookkeeping reads **18,446,741,876,593 cUSDT**.
  Its unchecked `FHE.sub` went below zero and wrapped around to near 2⁶⁴. Blind Mines never subtracts more than it
  reserved (escrow invariant, §1 fuzz test).

**MOCK** dry run on localhost (`proofs/local/exploit-results.json`) for comparison: Naive attacker net +1,979.99572
(10 wins of 20), Blind 0. That is the same per-win payout and the same total as Sepolia.

## 4. HCU and gas

From `proofs/hcu.json` / `proofs/hcu.md` (`fhevm.computeTransactionHCU` in the mock, which counts each FHE op
exactly, including the token's own). Limits per transaction: 20,000,000 HCU global and 5,000,000 sequential depth.

| Function | HCU (global) | % of 20M | Depth | % of 5M | Mock gas |
|---|---:|---:|---:|---:|---:|
| `play` (Classic mode) | 2,609,256 – 2,721,256 | ≤ 13.6 % | 1,403,000 | 28.1 % | 1.33 M – 1.45 M |
| `play` Quick, 1 tx (bet + reveal kMax tiles + settle) | 4,275,322 – 4,387,322 | ≤ 21.9 % | 1,857,000 | 37.1 % | 1.95 M – 2.02 M |
| `reveal` (1 tile or 10 tiles: same cost) | 140,002 | 0.7 % | 140,002 | 2.8 % | ~0.21 M – 0.23 M |
| `settle` (cash-out, cancel, after a mine) | 1,526,064 | 7.6 % | 823,000 | 16.5 % | ~0.56 M |
| `publishBoard` | 0 | 0 % | 0 | 0 % | 71 k |
| `attestBoard` (KMS `checkSignatures` + stats) | 0 | 0 % | 0 | 0 % | 150 k |

- **Constant shape.** An unfunded or over-cap `play` costs exactly the same HCU as a funded one. The test
  "execution gas and HCU are identical for an accepted and a refunded bet" checks this, so cost does not reveal
  whether a bet was accepted.
- The worst case, a Quick round at kMax, uses 37.1 % of the depth limit, so every round fits in one transaction.
**Gas on Sepolia** (receipts in `proofs/sepolia-runs.jsonl`, 750 transactions; min–max, median):

| Transaction | n | Gas used | Median |
|---|---:|---|---:|
| `play`, Quick (funded) | 35 | 6,552,246 – 6,813,505 | 6,688,124 |
| `play`, Quick, **unfunded** (accepted as a zero stake) | 51 | 6,552,234 – 6,758,078 | 6,660,158 |
| `play`, Quick, over the stake cap | 7 | 6,607,617 – 6,813,445 | 6,715,541 |
| `play`, Classic mode (bet only) | 38 | 4,444,864 – 4,678,528 | 4,500,194 |
| `reveal` | 54 | 638,551 – 736,533 | 736,471 |
| `settle` (cash-out, cancel, mine, idle) | 40 | 1,755,028 – 1,756,039 | 1,755,995 |
| `publishBoard` | 144 | 166,190 | 166,190 |
| `attestBoard` (KMS `checkSignatures` + stats) | 144 | 401,333 – 608,128 | 411,776 |
| NaiveMines `play` (same Quick round, no escrow) | 46 | 4,860,635 – 4,860,683 | 4,860,671 |

Funded, unfunded and over-cap Quick rounds land in the same gas range, so gas does not reveal whether a bet was
accepted. Sepolia gas is higher than the mock's because the FHEVM executor and ACL calls are real contract calls.

## 5. Latency

**Sepolia**, from `proofs/latency.md` (`pnpm latency`, 178 samples in `proofs/latency-samples.jsonl`). "Click →
result" = encrypt the stake + send the transaction + 1 confirmation + user-decrypt the result through the relayer,
measured from a script runner.

| Condition | Action | Samples | p50 | p95 | Median encrypt | Median tx | Median decrypt |
|---|---|---:|---:|---:|---:|---:|---:|
| One player (`LATENCY_RUN=30`) | Quick round | 30 | **36.6 s** | **44.9 s** | 12.9 s | 13.8 s | 9.3 s |
| Up to 10 players at once (`sepolia:e2e`) | Quick round | 35 | 68.8 s | 121.0 s | 22.8 s | 24.4 s | 13.0 s |
| Up to 10 players at once | `reveal` | 50 | 36.7 s | 69.1 s | — | 23.8 s | 13.1 s |
| Up to 10 players at once | all user actions | 148 | 48.2 s | 97.1 s | — | 23.9 s | 11.8 s |

Under load, both the encryption (the relayer's input-proof service) and inclusion slow down: median encrypt goes
from 12.9 s to 22.8 s and median tx from 13.8 s to 24.4 s.

The **MOCK** numbers in `proofs/local/latency.md` (125 samples, p50 0.1 s, p95 0.4 s) only show that the timing
pipeline works. There is no real relayer or block time behind them, so they are not quoted anywhere else.

## 6. Randomness

**MOCK**: `FHE.randEuint*` in the mock is not the network's randomness. The test checks the board construction
(bit thresholds per level), not the entropy source. 10,000 boards per level (`proofs/test-run-local.txt`):

| Level | p | Observed mine rate | Overall z | Max per-tile z | χ² (24 dof) | Max adjacent-tile correlation |
|---|---:|---:|---:|---:|---:|---:|
| CALM | 0.125 | 0.12527 | 0.41 | 2.81 | 22.61 | 0.0225 |
| CLASSIC | 0.25 | 0.24851 | 1.72 | 1.99 | 21.59 | 0.0170 |
| WILD | 0.5 | 0.50049 | 0.49 | 2.06 | 10.27 | 0.0172 |

Thresholds: per-tile z < 4.5, overall z < 4, χ² < 51.18 (p = 0.001 at 24 dof), |correlation| < 4.5/√N. All pass.

**Sepolia** (`pnpm stats` and `pnpm verify` over all **144 attested boards**, every tile of every board, read and
KMS-verified on-chain; `proofs/stats.md`, `proofs/audit-report.md`):

| Level | p | Boards | Tiles | Mines | Observed | 95 % Wilson CI | p inside? | Per-tile χ² (24 dof) |
|---|---:|---:|---:|---:|---:|---|---|---|
| CALM | 0.125 | 34 | 850 | 104 | 12.24 % | 10.20 – 14.61 % | yes | 24.37 (p = 0.44) |
| CLASSIC | 0.25 | 32 | 800 | 233 | 29.13 % | 26.08 – 32.37 % | **no** | 40.63 (p = 0.018) |
| WILD | 0.5 | 78 | 1,950 | 991 | 50.82 % | 48.60 – 53.04 % | yes | 13.79 (p = 0.95) |

**CLASSIC is outside its interval, and we report it as measured.** It is 233 mines where 200 were expected
(z = 2.70, two-sided p ≈ 0.007 for that level; the chance that at least one of three levels is this far out is about
2 %). What we checked:
- The excess is spread over the boards: per-board mine counts run from 2 to 11 (mean 7.3, expected 6.25), no bit
  above tile 24 is ever set, and no tile is stuck (per-tile counts 2 to 18 of 32).
- A CLASSIC board is the AND of two `FHE.randEuint32` words (`MinesBoard.sol`). If two words in one transaction were
  correlated, the AND would be biased upwards, but CALM, the AND of **three** words in the same way, comes out at
  12.24 % against 12.5 %, and WILD (one word) at 50.82 %.
- The board is drawn in the bet transaction before any player choice, and every round's board is counted, so the
  scenario mix (play-until-mine, cash-out) cannot select boards.

Our reading is sampling noise on a small sample (32 boards), but 32 boards cannot rule out a problem in the network's
randomness; more CLASSIC rounds will tighten it, and `/verify` recomputes the table live from the chain. The 10,000
mock boards per level above pass every test, but the mock's entropy is not the network's.

**Survival per revealed-tile count k** is in `proofs/stats.md` (21 cells); 2 miss (CALM k = 3 and k = 5, 0 wins of 4
each). Those cells are dominated by the e2e "play until a mine" scenario, which by construction keeps revealing until
it loses, so survival per k is biased in this data set and is not a test of the odds. The board-level mine rate
above is not affected by that choice.

## 7. Static analysis

**Slither 0.11.3** (`contracts/scripts/slither.sh`, output in `proofs/slither.txt`). It compiles from the files on
disk with the project's solc settings. Hardhat's own artifacts can't be used: the FHEVM plugin rewrites
`ZamaConfig.sol`'s local-mock entry at compile time, and Slither then rejects the artifacts as out of sync. The
Sepolia entry is not touched, and it matches the SDK's Sepolia preset (ACL `0xf0Ff…433D`, KMSVerifier `0xbE0E…311A`).
CI fails on any High finding.

BlindMines.sol: 37 results (the same number for NaiveMines.sol).

| Detector | Impact | Count | Disposition |
|---|---|---:|---|
| `unused-return` | Medium | 30 | **Accepted.** 26 are `FHE.allow*`, `allowThis`, `allowTransient` and `makePubliclyDecryptable`, which return their input handle for chaining; ignoring it is the documented FHEVM usage. 1 is `MinesMath.params` (only `words` is needed). 3 are `token.confidentialTransfer` of a refund, a payout or a pool withdrawal, which return the amount actually sent. These always send from the game's own balance, and that balance covers them by construction. The escrow invariant (`balance == pool + Σ(stake + locked)`) is checked after each of 520 random actions in the fuzz test, and the payout test checks the exact amount. A silent zero there would break that invariant. |
| `reentrancy-no-eth` | Medium | 4 | **False positive.** The flagged external calls are FHEVM system calls (`FHE.fromExternal`, `FHE.ne/and/allow`, `makePubliclyDecryptable`, `checkSignatures`) to the protocol's fixed ACL, coprocessor and KMSVerifier contracts, not to user-supplied addresses. Every state-changing entry point (`play`, `reveal`, `settle`, `publishBoard`, `attestBoard`, `fundPool`, `withdrawPool`) is `nonReentrant`, and the "cross-function" readers Slither names are `view` getters. A malicious-token re-entry test (`ReentrantToken`) confirms the guard. |
| `reentrancy-benign` | Low | 2 | False positive, same reason (state written after `fromExternal` / `checkSignatures`). |
| `timestamp` | Low | 1 | **Accepted.** `settle` lets a stranger settle only after `IDLE_TIMEOUT`. A validator can shift the timestamp by seconds against a 30-minute timeout, and an idle settle pays an alive player at the current multiplier, so it cannot hurt the player. |

NaiveMines adds 1 informational `dead-code` result. Its other findings mirror BlindMines'; it is a deliberately
vulnerable control and is never offered to real players.

**solhint**: 0 errors, 97 warnings (NatSpec completeness, named mapping parameters, gas-style hints). Test harnesses
and mocks are excluded via `.solhintignore`.

**ACL guard** (`check-no-board-allow.mjs`, in CI): fails the build if any production contract grants an ACL
permission on a board handle, other than exactly one `allowThis(board)` and one `makePubliclyDecryptable(board)`
inside `publishBoard`. Checked in both directions: it passes on the real code, and an injected
`FHE.allow(board, msg.sender)` made it exit 1.

**Client bundle secret scan** (`web/scripts/check-bundle-secrets.mjs`, in CI): searches `.next/static` for every
server-side secret value from the environment (with and without `0x`), the secret variable names, and PEM blocks.
Latest run: 215 files, 0 hits.

## 8. Bugs found during testing, and fixes

| # | Found by | Bug | Fix |
|---|---|---|---|
| 1 | Playwright (`tour.spec.ts`) | Each tour step is its own one-step driver.js tour, so driver.js labelled **every** step "Done" and disabled "Back". | Use `highlight()` with explicit buttons per popover. The test walks all 9 steps across 5 pages and checks that "Done" appears only on 9/9. |
| 2 | Playwright + axe | `/verify/[id]` had no `<h1>` while loading, on error or when unconfigured (and was stuck on "Gathering evidence" with no contracts). | A heading in every state, plus a clear "Contracts not configured" message. |
| 3 | Code review of the browser audit | The `/verify` page took the attested multiplier and clicks from the **settle** event, so the "outcome" check compared a value with itself. | Read them from `BoardAttested`. The shared audit now also requires attested clicks to equal settled clicks. Unit tests cover each tampered field. |
| 4 | Code review of the Exploit Lab | The live attack had a fake "move Naive winnings aside" step. | Removed. Blind is played first, then Naive, so every displayed number comes from a real transaction. |
| 5 | Production build check | Static prerendered pages can't carry a per-request CSP nonce, so scripts would have been blocked. | Dynamic rendering (`await headers()` in the layout). A Playwright test checks that the nonce changes per request. |
| 6 | Constant-shape test | The first funded/refunded gas comparison differed by 37,000 gas. That came from cold storage for whichever player went first, not from the contract. | Warm-up round, and compare execution gas with calldata cost removed. Execution gas and HCU are now identical. |
| 7 | Coverage run (50 boards) | With few boards, a CALM tile with zero mines gave a divide-by-zero correlation (NaN), and the test failed. | Skip zero-variance tile pairs, and require all 24 pairs to be defined at ≥ 1,000 boards. |
| 8 | Sponsor code review | The exported `MockUSDT` ABI lacked `allowance`, so the sponsor's "approve only if needed" check would have failed at runtime. | Added it to `export-abi.mjs` and regenerated the ABI. |
| 9 | axe on mobile (`/how-it-works`) | Wide tables scroll horizontally on phones but could not be reached by keyboard (`scrollable-region-focusable`, serious). | Each scroll container is a focusable, labelled region. |
| 10 | Abuse tests (`onboard-abuse.test.ts`) | When a grant failed, the route said "retry in a minute" but had already used up the address's one grant for 24 h. A retry after a partly sent grant would also have sent ETH twice. | `grant` reports what it already sent. If nothing went out, the budget and the address slot are released, so the retry works. If something went out, nothing is released and the response lists the tx hashes. The same rule applies to top-up and lab. A mutation check confirmed the test fails without the fix. |
| 11 | ESLint (jsx-a11y) | `aria-pressed` on a `gridcell` (invalid role/attribute pair). | `aria-selected`. |
| 12 | Slither | Slither refused Hardhat's artifacts (see §7). | Wrapper script that compiles the files on disk with the same settings. |
| 13 | First Sepolia exploit run | The relayer SDK checks ACL permissions on our RPC, which is load-balanced. A node a block behind the one that mined our transaction made a decrypt fail. Worse, the same lag could serve the pre-transaction balance handle and make a payout look like 0, which would silently fake the thesis result. | Reads that follow our own transactions are pinned to the block of the latest receipt (`fresh()`), and stale-node errors are retried (`retryStale()`). |
| 14 | Same investigation | `contracts/scripts/` was missing from `tsconfig.json`, so the proof scripts were never type-checked. | Included; `tsc --noEmit` is clean and runs in CI. |
| 15 | axe against the live contracts | With contracts configured, the board rendered `gridcell` tiles without `row` parents (critical). | The board is a labelled group of toggle buttons (`aria-pressed`, row and column in each label). |
| 16 | Sepolia e2e (run 1) | A run stopped between `approve` and `wrap` left a 400 USDT allowance. The USDT mock, like real USDT, rejects changing a non-zero allowance to another non-zero value, so every later `approve` reverted. | `mintAndWrap` reads the allowance, resets it to 0 if needed, and skips the approve when it already matches. |
| 17 | Sepolia e2e (run 2) | With 10 players starting at once, the egress proxy dropped TLS handshakes and relayer fetches: 35 of the first 49 scenarios failed with transport errors. A first retry layer on `network.provider.request` caught none of them, because hardhat-ethers calls the legacy `send()`. | Transport retries for every JSON-RPC call (a send only when the request provably never left, or as a byte-identical raw resend), for input encryption and for decryption; players start 4 s apart. Next run: 64/64 rounds, 0 failures. |
| 18 | Same run | `decryptHit` and three `getRound` reads lacked the stale-node retry, which gave two "not authorized to user decrypt" failures. | Wrapped in `retryStale`. |
| 19 | Same run | After its "idle" scenario a player could not start another round for 30 minutes, so it skipped all its remaining scenarios. | Each player runs its idle scenario last; the keeper settles it after the timeout. |
| 20 | Run 3 | A `play` broadcast by an interrupted run mined a minute later (2-wei tip) and left an unexpected active round, so the player skipped its scenarios again. | An unexpected active round is settled by its own player and logged as such. |
| 21 | ETH sweep script | A transfer with a fixed 21,000 gas limit mined with status 0. On Sepolia today, sending ETH to an empty account costs 204,600 gas (the same figure as every `eth.topup` in the log). | The sweep estimates gas. The sponsor's ETH grant already used estimation. |
| 22 | Gas measured on Sepolia vs code review | The sponsor's guest grant sent `wrap` with a fixed 600,000 gas limit; Sepolia wraps measured 817,108–937,149 gas (32 wraps). Every guest onboarding would have run out of gas. | 1,300,000, with the measurement cited in the code. The browser test below onboarded a guest on Sepolia. |
| 23 | Browser test of guest onboarding on Sepolia (`web/scripts/present.mjs`) | `RELAYER_URL=` (empty, as in `.env.example`) failed URL validation, so `/api/onboard` returned 500. | Empty variables count as unset. |
| 24 | Same test | After a failed grant the play page said "Finishing setup…" forever, with no way to retry there. | The error is shown with a retry button; "Finishing setup…" is hidden on error. |
| 25 | Lighthouse | `/verify` had CLS 0.45 (mobile) and 0.895 (desktop): the summary line and download button appeared above the table when ~100 rounds arrived at once. | Both are always rendered and the table keeps a minimum height while loading: CLS 0.008 / 0.001. |
| 26 | Sepolia e2e finalize | The keeper loop pinned reads to the script's last mined block; after a 20-minute pass that block was > 128 blocks old and the public RPC refused it as an archive request. | Finalize reads at `latest`; `E2E_FINALIZE_ONLY=1` resumes the keeper phase without any player action. |
| 27 | Browser test of a guest **Quick round** on Sepolia | **The guest could not play at all.** `send()` simulated with `account: <address>`; viem carries that account into the request, so `writeContract` sent `eth_sendTransaction` and asked the public node to sign: "unknown account", shown as "HTTP request failed". The Playwright suite never sent a real transaction, so it could not catch this. | Simulate with the wallet client's own account object (a LocalAccount for guests signs in the browser). Re-test: round #141 sealed and settled from a fresh browser, all four setup steps green. |
| 28 | Same test | The first Play click waits for the one-time game approval, but the button showed nothing for ~12 s; background setup could send a second `setOperator` at the same time. | An "Approving the game…" state, and one approval in flight per account. |
| 29 | Same test | The SDK's encrypt worker probes `fetch("data:…")`, which the CSP blocked (console error). | `data:` allowed in `connect-src` (it cannot reach any host). |
| 30 | Recording the README GIF (guest Quick round) | After a round ended, the multiplier panel kept the previous round's level and click count (it showed 2.3467× on a fresh CALM pick). | The panel takes level and clicks from the round only while it is ACTIVE, otherwise from the player's current picks. |
| 31 | Same recording | Right after settle, the page re-read the round from the load-balanced public RPC at `latest` and one node was behind: it returned an empty round, so the board went blank and the result read "→ 0 cUSDT" although round #143 had settled on-chain with tiles 7 and 13 open. | After every receipt the client pins reads to that block (`blockNumber`) for 30 s and retries a lagging node up to 5 times. Re-recorded: the last frame shows the win, both tiles and the new balance. |
| 32 | Browser test from the landing page (reload while funding) | A guest who reloaded or left the page while `/api/onboard` was running kept a burner with no "funded" mark, so setup never started and the play page said "Finishing setup…" forever. (The grant itself still arrives: the server finishes it.) | On restore, a burner without the mark is checked on chain (ETH, then a cUSDT balance) for up to 2 minutes, then marked funded; with no ETH after a minute the retry card is shown. Re-test: reload 6 s into funding, Funding ✓ after the reload, CALM Quick round won and paid. |
| 33 | Lighthouse, mobile | Landing page Performance 67 (LCP 4.6 s, TBT 630 ms): every page shipped the Zama SDK and relayer client (~760 KB), wagmi/RainbowKit/WalletConnect (~290 KB), driver.js and all of framer-motion before first paint. | The Zama SDK loads on first encrypt/decrypt; the wallet stack loads on `/play`, `/lab`, `/verify/[id]`, for returning visitors or on first input (a light context serves the page until then); driver.js when a tour step shows; framer-motion's features after paint (`LazyMotion`); viem for the live stats after paint. Landing JS 1,495 KB → 919 KB (uncompressed); mobile Performance 91 (median of 3). |

## 9. Known limitations

- **CLASSIC's observed mine rate (29.13 % over 32 boards) is outside its 95 % interval** (§6). We report it as
  measured; more boards will tell noise from a randomness problem.
- **Latency is tens of seconds** per action on Sepolia (§5): encryption, a block and a relayer decryption.
- **Rounds after #144 (one browser test round and the 30 latency rounds) are left to the scheduled keeper** to publish
  and attest, not to the e2e script,
  so they are not in the 144-round `pnpm verify` and `pnpm stats` above.
- **OZ confidential-contracts 0.5.3** sends 0 for a never-initialized balance instead of reverting with
  `ERC7984ZeroBalance`. Blind Mines treats both the same way (see ARCHITECTURE.md, deviations).
- Mock randomness is not network randomness; only the Sepolia statistics say anything about the entropy source.
- The keeper runs on a GitHub Actions cron (every 10 minutes). GitHub can delay scheduled runs. Delay only postpones
  publication and attestation; it cannot affect payouts.
- Without Upstash Redis, local development uses an in-memory rate limiter. Production refuses to serve the sponsor
  endpoints without Redis (unit-tested: the relayer proxy returns 503).
- The cUSDT used here is Zama's test token with no value. Real-money wagering would need gaming licences.

## 10. Lighthouse

From `proofs/lighthouse.md` (`web/scripts/lighthouse.mjs`, Lighthouse 12.8.2, local production build, median of 3
runs; mobile uses Lighthouse's simulated slow 4G and 4× CPU slowdown).

| Page | Mobile perf | Desktop perf | Accessibility | Best practices | SEO |
|---|---:|---:|---:|---:|---:|
| `/` (landing) | **91** | **100** | 100 | 100 | 100 |
| `/play` | 90 | 100 | 100 | 100 | 100 |
| `/verify` | 73 | 90 | 100 | 96 (mobile) / 100 | 100 |
| `/lab` | 84 | 100 | 100 | 100 | 100 |
| `/how-it-works` | 89 | 100 | 100 | 100 | 100 |
| `/videos` | 95 | 100 | 100 | 100 | 100 |

`/verify` is the slowest on mobile because it does the audit in the browser: it reads every round's events from
Sepolia and recomputes all checks, then renders the whole table (144 rows today). One of its three mobile runs scored
96 on best practices; a separate browser probe of the same page logged no console errors or failed requests, so we
take it as a transient RPC error during that run. Before the lazy-loading change (§8 #33) the landing page scored
67 on mobile.

