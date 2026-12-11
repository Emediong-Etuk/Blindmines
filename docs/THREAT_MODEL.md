# Blind Mines — Threat Model

Scope: `BlindMines.sol` (the game), the keeper, the web app and its API routes. `NaiveMines.sol` is **intentionally
vulnerable**. It exists only as the Exploit Lab control, so it is out of scope except as a target we attack ourselves.

## Assets

| Asset | Where | Who may learn / move it |
|---|---|---|
| Board (25-bit mine map) | `euint32`, ACL = game only until published | nobody while ACTIVE/SETTLED; everyone after `publishBoard` (≥ 96 blocks after settle) |
| Player stake, payout, `alive`, `lastHit`, `lastError` | `euint64` / `ebool` / `euint8` | the player (user decryption) and the game |
| `locked` (house reservation per round) | `euint64` | the game only |
| House pool | `euint64` | owner (user decryption) and the game |
| Escrow (Σ stake + locked of ACTIVE rounds) | game's cUSDT balance | released only by `settle` |
| Sponsor / keeper / deployer keys | server env (Vercel, GitHub Actions secrets) | operators only |
| Guest burner keys | browser IndexedDB | the guest only (never sent to the server) |

## Actors

Player · attacker (any EOA or contract) · house/owner · keeper · Zama relayer · KMS + coprocessors · RPC provider ·
validators (reorgs) · the web server.

## Attacks and mitigations

| # | Attack | Mitigation | Evidence |
|---|---|---|---|
| A1 | **Free bet**: bet more than you hold. ERC-7984 moves 0 silently and a naive game pays on the requested amount | Account on `sent` (what actually moved), `funded = sent > 0`, partial transfers are all-or-nothing in OZ | `BlindMines.money.test.ts` "free bets"; `exploit-replay.ts` Part A |
| A2 | **Never-initialized balance** | OZ 0.5.3 takes the same silent-zero path, handled as A1 | test "never-initialized balance" |
| A3 | **Silent overflow**: a huge stake × multiplier wraps mod 2^64 | Clamp to `MAX_STAKE = 100 cUSDT` before any `FHE.mul`. Max product < 2^64 (tested) | "over-cap bet", "harness: unclamped product wraps" |
| A4 | **Phantom payout**: the pool can't cover a win, the transfer silently sends 0 | Reserve the max net win at bet time (`locked`). Refund uncovered bets in the same tx. `payout ≤ stake + locked` by construction | "phantom payouts" tests; fuzz invariant; exploit Part B |
| A5 | **Peeking at the board** (player, owner, keeper, deployer) | Only `FHE.allowThis(board)`; no function grants a board; CI grep `check:acl`; the `/verify` ACL-log check | "nobody holds an ACL grant on a live or settled board" |
| A6 | **Reorg reveal**: publish the board, the settle block is reorged, and the round is live again with a public board | `publishBoard` only after `settledBlock + 96` blocks (Zama reorg guidance: > 95) | "publishBoard before 96 blocks reverts" |
| A7 | **Forged / replayed attestation** | `FHE.checkSignatures` binds the KMS proof to the board handle. The status gate (`PUBLISHED → ATTESTED`) stops double attestation | "corrupted proof, forged cleartext, another round's proof and wrong ABI types all revert" |
| A8 | **Pull someone else's funds** via operator approval | `play`/`fundPool` pull only from `msg.sender` | "operator approval never lets a third party pull a player's funds" |
| A9 | **Re-entrancy** through the token callback | `ReentrancyGuardTransient` on every entry point; checks-effects-interactions in `_settle` | "re-entrancy through a hostile token is blocked on every entry point" |
| A10 | **Side channel**: gas, HCU or event shape reveals whether a bet was accepted, or win vs loss | Always one pull, one refund (maybe 0), one payout (maybe 0). Same FHE op sequence on every path | "play emits the same transfers…", "execution gas and HCU are identical…", "settle always emits exactly one payout transfer" |
| A11 | **Owner rug**: withdraw escrow, change odds, read boards | `withdrawPool` is capped by the free pool (over-withdraw sends 0). No setters for odds/tables/delays. No proxy. No board ACL path. `renounceOwnership` disabled | "owner can withdraw free pool but never escrow" |
| A12 | **Griefing a live round** (keeper or stranger settles early) | Strangers can settle only after 30 min idle, and an alive round is paid at its current multiplier. The keeper can't hurt the player | "idle settle by a stranger pays an alive player" |
| A13 | **Pause abuse** | `pause` blocks only `play`. Reveal/settle/publish/attest always work | "pause blocks only play" |
| A14 | **Biased randomness** | `FHE.randEuint32` (coprocessor PRNG), no modulo, AND of independent words. Observed rates published with Wilson CIs and chi-square | `Randomness.mock.test.ts`; `pnpm stats` on Sepolia |
| A15 | **Tile-choice games**: open a tile twice, open > kMax, out-of-range bits | Plaintext checks on `openedMask`, `BOARD_MASK`, `kMax` | "rejects 0, out-of-range bits, repeated tiles and exceeding kMax" |
| A16 | **Onboarding faucet drain** (server) | Turnstile, Upstash limits (1/address/24h, ≤ 5/IP/day, global daily ETH budget), kill switch, zod validation, a low-balance sponsor wallet | load/abuse tests (Day 3) |
| A17 | **Key leakage** | Keys only in server env; `.env` git-ignored; CI grep of the client bundle; burner keys never leave the browser | CI |
| A18 | **Malicious relayer / RPC** | The relayer can't forge KMS signatures (`checkSignatures` on-chain). Wrong RPC data is caught by recomputation against attested values; there is a fallback RPC | `/verify`, `pnpm verify` |

## Residual risks (honest)

- **Trust in Zama's KMS threshold and coprocessors.** If they collude, they could decrypt boards early. This is inherent
  to FHEVM today.
- **Randomness source.** `randEuint32` is produced by the coprocessors. We can test it statistically but can't prove it
  unbiased.
- **Liveness of publication** depends on someone calling `publishBoard`/`attestBoard` (keeper, frontend, anyone). If
  everyone stops, boards stay sealed; funds are not affected.
- **The house can run out of free liquidity.** Bets are then refunded (`lastError = 3`), not underpaid.
- **Testnet only.** cUSDTMock is a mock token; real-money wagering needs gaming licensing.
- **Pool cap.** `pool` is a `euint64`. It is bounded by the token's own `euint64` total supply, so `FHE.add` on funding
  can't wrap.

## Static analysis

See [`TESTING_REPORT.md` §7](TESTING_REPORT.md#7-security-static-analysis) for Slither and solhint findings and their
dispositions.
