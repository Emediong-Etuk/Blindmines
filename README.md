# Blind Mines

**Confidential Mines on Zama FHEVM.** The board is encrypted on-chain, and nobody (not the player, not the house,
not us) can decrypt it while the round is live. Payouts can't be faked by ERC-7984's silent-zero transfers.

<p align="center"><img src="docs/media/quick-round.gif" width="640" alt="A guest plays a Quick round on Sepolia: pick two tiles, the stake is encrypted, one transaction seals the board, reveals and settles, and the decrypted win is shown"></p>
<p align="center"><sub>A real guest round on Sepolia (round #144), recorded with <code>web/scripts/record-gif.mjs</code>. The wait for the transaction is sped up 10× and labelled as such.</sub></p>

## ▶ Live demo: **[SITE_URL](SITE_URL)**: no wallet needed

Click **Play instantly**: a testnet guest wallet is created in your browser and funded for you. No extension, no
faucet, no popups. Sepolia testnet only.

Videos: [Pitch (≤ 3 min)](PITCH_URL) · [Technical walkthrough (≤ 3 min)](TECH_URL) · also on the site at `/videos`.

---

## The problem

> **On Zama, a cUSDT (ERC-7984) transfer that exceeds the sender's balance doesn't revert. It confirms and moves 0.**
> So a confidential game that pays on the stake it *asked for* instead of the stake it *actually received* accepts
> bets from a wallet holding 0.000001 cUSDT. We measured it on Sepolia: in 20 rounds of 100 cUSDT, that wallet took
> a naive Mines contract for **+197.999572 cUSDT**. Against Blind Mines it netted **exactly 0**.
> ([`proofs/exploit-results.json`](proofs/exploit-results.json))

The second failure is the same mechanism on the way out. When a naive game's pool can't cover a win, its payout
transfer silently sends 0: the round says "won" and the player gets nothing. On Sepolia, NaiveMines produced
**1 such phantom payout out of 1 honest win**; Blind Mines produced **0**.

**Would this exist without Zama? No.**
- On a transparent chain, Mines can't be fair: the board in storage is readable, a VRF output is public once
  fulfilled, and "provably fair" casinos keep the server seed, so an insider knows the board.
- With FHEVM the board is generated encrypted inside the bet transaction (`FHE.randEuint32`), and the ACL grants
  nobody a decryption right to it until 96 blocks after the round settles.
- The silent-zero trap is itself specific to confidential tokens. On an ERC-20 chain `transferFrom` reverts and the
  bug can't happen. Here the contract can't branch on encrypted conditions, so it has to be designed around it.

## The solution

- **An encrypted board nobody can decrypt.** 25 independent mines from `FHE.randEuint32`, ACL = the game contract
  only. No `FHE.allow` to anyone while the round is live.
- **Pay on `transferred`, not `requested`.** The stake is the handle that actually moved; a short balance becomes a
  zero stake. Over-cap stakes become zero before any multiplication (FHE math wraps silently).
- **Max win reserved at bet time.** The maximum net win is moved from the free pool into the round's reservation in
  the bet transaction; uncovered bets are refunded in that same transaction, with an encrypted error code.
- **Constant-cost bitmask reveals.** The board is one `euint32`; a reveal of 1 or 10 tiles is one AND plus one
  comparison: **140,002 HCU either way**.
- **Reorg-safe publish + on-chain KMS-proof attestation.** Boards become publicly decryptable only > 95 blocks after
  settlement (96, per Zama's reorg guidance), then the decrypted board is posted with `FHE.checkSignatures`.

## Proof

Every number below comes from a script run against the live Sepolia contracts; outputs are in [`proofs/`](proofs/),
and every transaction is in [`proofs/sepolia-runs.jsonl`](proofs/sepolia-runs.jsonl).

| Claim | Measured | Source |
|---|---|---|
| Unfunded bets can't win | 0.000001-cUSDT wallet, 20 Quick rounds × 100 cUSDT: **Naive +197.999572 · Blind 0** | [`exploit-results.json`](proofs/exploit-results.json) |
| Wins can't silently pay 0 | Drained pool, honest winner: **Naive 1 of 1 won rounds paid 0 · Blind 0 silent payouts** | same, `phantomPayouts` |
| Uncovered bets are refunded in the same tx | 10 cUSDT bet vs a 500 free pool: accepted 0, `lastError = 3`, balance change 0 ([tx](https://sepolia.etherscan.io/tx/0xebe536227df2ab30788fb2881ae9fd033106ffdeeeae336b448723c1da410ef4)) | same, `uncoveredBetRefund` |
| Nobody can decrypt a live board | **144 of 144 boards**: every ACL grant on the board handle went to the game contract only; 576 live ACL reads (player, owner, deployer, token) all false | [`audit-report.json`](proofs/audit-report.json) |
| Odds are as advertised | RTP 99.00 % at every k (integer Q16 table on-chain). Observed over 144 KMS-attested boards: CALM 12.24 % (p 12.5 %), WILD 50.82 % (p 50 %) inside their 95 % intervals; **CLASSIC 29.13 % (p 25 %, 32 boards) is outside**, see [limitations](#honest-limitations) | [`stats.md`](proofs/stats.md) |
| Reveal cost is constant | 140,002 HCU for 1 tile and for 10 tiles | [`hcu.md`](proofs/hcu.md) |
| A Quick round fits in one tx | 4,275,322–4,387,322 HCU global (≤ 21.9 % of 20M), 1,857,000 depth (37.1 % of 5M) | [`hcu.md`](proofs/hcu.md) |
| Usable latency on Sepolia | Quick round, click → decrypted result, one player: **p50 36.6 s, p95 44.9 s** (30 rounds; encrypt 12.9 s, tx 13.8 s, decrypt 9.3 s median). 10 players at once: p50 48.2 s, p95 97.1 s (148 actions) | [`latency.md`](proofs/latency.md) |
| Every settled round verifies | `pnpm verify` with no wallet: **144 PASS · 0 PENDING · 0 FAIL** (sealed, ACL, publish delay, KMS proof, outcome, payout) | [`audit-report.md`](proofs/audit-report.md) |

## Run it in 5 minutes

**(a) No setup.** Open **[SITE_URL](SITE_URL)** → **Play instantly**.

**(b) Verify every round without a wallet** (reads Sepolia, decrypts published boards, checks KMS proofs):

```bash
pnpm i && pnpm verify
```

**(c) Local tests** (Hardhat + FHEVM mock; no keys, no network):

```bash
pnpm i && pnpm test
```

Requirements: Node 22, pnpm 10.

## Contracts (Sepolia)

| Contract | Address | Deploy tx |
|---|---|---|
| BlindMines | [`0xDDd5442Fdd125459a4f27135CD3bC65F8bbb7428`](https://sepolia.etherscan.io/address/0xDDd5442Fdd125459a4f27135CD3bC65F8bbb7428#code) | [`0xcd2de745…`](https://sepolia.etherscan.io/tx/0xcd2de74512a05e8350aed7289bab68a1366e2d7fa4fde3cb1cedd572ddc04a65) (block 12315182) |
| NaiveMines (intentionally vulnerable control) | [`0xacad23EfA09D2f90b21fe2A189e86F0a519c41E0`](https://sepolia.etherscan.io/address/0xacad23EfA09D2f90b21fe2A189e86F0a519c41E0#code) | [`0x3e787621…`](https://sepolia.etherscan.io/tx/0x3e787621a2d9f65c31bb9fcdae36e1f892979690c069626453156f805e422eb6) (block 12315184) |
| cUSDTMock (Zama, ERC-7984) | [`0x4E7B06D78965594eB5EF5414c357ca21E1554491`](https://sepolia.etherscan.io/address/0x4E7B06D78965594eB5EF5414c357ca21E1554491) | n/a |

Both game contracts are **source-verified on Etherscan** (links above, `#code`; [`proofs/etherscan/verified.json`](proofs/etherscan/verified.json)).
Compiler: solc 0.8.27, `cancun`, optimizer 200 runs. Full record: [`proofs/deployments.json`](proofs/deployments.json).
House pool funded with 5,000,000 cUSDT (BlindMines) and 2,000 cUSDT (NaiveMines).

## How it works

```
 Browser (Next.js)                Server (Vercel API routes)        Ethereum Sepolia
 guest burner / RainbowKit  ──▶   /api/onboard  /api/topup     ──▶  cUSDTMock (ERC-7984)
 Zama SDK (WASM, worker)          /api/relayer/[chainId] proxy      BlindMines  (the game)
  encrypt stake, user-decrypt     /api/rounds (index cache)         NaiveMines  (vulnerable control)
  public-decrypt boards                                              FHEVM ACL / KMSVerifier
                                  keeper (GH Actions, 10 min) ─────▶ settle idle · publish · attest
```

**Round state machine**

```
NONE ──play──▶ ACTIVE ──reveal*──▶ ACTIVE ──settle──▶ SETTLED ──(>96 blocks) publishBoard──▶ PUBLISHED ──attestBoard(KMS proof)──▶ ATTESTED
                 │   (player; or anyone after 30 min idle)
                 └── Quick mode: play + reveal + settle in one tx
```

**Who can decrypt what (ACL)**

| Value | Type | Decryptable by | When |
|---|---|---|---|
| Board | `euint32` | nobody → everyone | public only after `publishBoard` (> 96 blocks after settle) |
| Stake, payout, `alive`, `lastHit`, `lastError` | `euint64` / `ebool` / `euint8` | the player | immediately (user decryption) |
| Round reservation (`locked`) | `euint64` | nobody (game only) | never |
| House pool | `euint64` | owner | always |

**Levels.** Each tile is a mine with probability 1/8 (Calm, up to 25 tiles, max ×27.89), 1/4 (Classic, 16 tiles,
max ×98.78) or 1/2 (Wild, 6 tiles, max ×63.36). Multipliers are an integer Q16 table on-chain, RTP 99.00 % at every k.

**FHE correctness checklist** (enforced in code review and tests; details in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)):
every encrypted value gets `FHE.allowThis` before reuse · no `FHE.allow(board, …)` · `allowTransient` for token calls ·
no branching on encrypted values (`FHE.select` everywhere, constant shape) · clamp before `FHE.mul` · power-of-two
randomness only · `FHE.checkSignatures` before trusting a decrypted value · errors reported through an encrypted code.

## Fairness and confidentiality

- **Private while live:** the board (from everyone), your stake and payout (from everyone but you), the house's
  reservation for your round.
- **Public:** that a round exists, its level, which tiles you opened, how many clicks, timestamps.
- **After settlement:** your win/loss stays private until the board is published ≈ 19 minutes (96 blocks) later.
  Amounts stay private forever.
- **Why the delay:** ACL grants reach the Gateway as soon as a block is included. Publishing in the settle block
  would let a reorg turn a round back to ACTIVE with a known board. Zama recommends > 95 blocks for high-value secrets.

Threats and mitigations: [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md).

## Testing

| Suite | Result |
|---|---|
| Contracts (Hardhat + FHEVM mock) | 71 passing; **100 %** lines, branches and functions on BlindMines, MinesCore, MinesMath, MinesBoard ([`coverage.md`](proofs/coverage.md)) |
| Invariant fuzz | game balance = pool + Σ(stake + reservation) after every random action |
| Sepolia exploit replay | see Proof above |
| Sepolia end-to-end | 10 players at once, 64 rounds (Quick, cash-out, cancel, until-mine, idle → keeper, unfunded, over-cap): **64 pass, 0 fail**; the keeper then published and attested every board ([`sepolia-e2e.txt`](proofs/sepolia-e2e.txt)) |
| Web unit tests (Vitest) | 21 passing, including onboarding abuse (bursts, per-IP caps, daily budget, kill switch, retries) |
| Browser (Playwright + axe, desktop + Pixel 7) | 38 passing, WCAG 2.1 AA (no serious/critical violations) |
| Slither | 0 high; every finding explained ([`slither.txt`](proofs/slither.txt)) |
| Lighthouse (median of 3) | Landing **91** mobile / **100** desktop Performance; 100 Accessibility, Best practices and SEO ([`lighthouse.md`](proofs/lighthouse.md)) |

Full report: [`docs/TESTING_REPORT.md`](docs/TESTING_REPORT.md).

## Honest limitations

- **Trust:** confidentiality and decryption rely on Zama's protocol (coprocessors + threshold KMS). We remove
  app-level trust (no one, us included, has an ACL grant on a live board), not protocol-level trust.
- **One bit per reveal on a reorg:** per-reveal results are granted to the player immediately (gameplay needs it), so
  a natural reorg could leak 1 bit about a dropped reveal. Full boards are protected by the 96-block delay.
- **Win/lose is private for ≈ 19 minutes**, then the board is published. Amounts stay private forever.
- **Pool probing:** a player learns 1 bit per bet about pool coverage (accepted or refunded), so many probing bets
  could coarsely estimate the house pool.
- **CLASSIC's observed mine rate is high so far:** 233 mines on 800 tiles (29.13 %, 32 boards) against p = 25 %,
  outside the 95 % interval (z = 2.7; with three levels, about a 2 % chance by luck). CALM and WILD are inside. The
  generator ANDs independent `FHE.randEuint32` words and CALM, which ANDs three of them, is on target, so we read it
  as noise on a small sample, but the data can't rule out a randomness problem yet. `/verify` keeps the live count.
- **Independent mines:** each tile is a mine independently, so the mine count varies per board. This is deliberate,
  for exact power-of-two odds, unlike fixed-count Mines.
- **Sepolia latency:** a Quick round takes about 37 s from click to decrypted result (p95 45 s) with one player, and
  p95 97 s per action with 10 players at once. Encryption (ZK proof via the relayer), one Sepolia block and the
  relayer's user decryption each take a large share; it is a testnet game, not an instant one.
- **Testnet only** (cUSDTMock). Real-money deployment needs gaming licences and a mainnet relayer API key.
- **Guest burner keys** live in the browser (IndexedDB) and are for testnet only.

## Zama resources used

| Resource | Where |
|---|---|
| `@fhevm/solidity` 0.11.1 (`FHE`, `ZamaEthereumConfig`) | `contracts/contracts/*.sol` |
| FHE random (`FHE.randEuint32`) | `contracts/contracts/lib/MinesBoard.sol` |
| ACL (`allowThis`, `allow`, `allowTransient`, `makePubliclyDecryptable`) | `MinesCore.sol`, `BlindMines.sol` |
| Public decryption + `FHE.checkSignatures` | `MinesCore.attestBoard`, `keeper/` |
| Error-handling pattern (encrypted error codes) | `BlindMines._openStake`, `lastError` |
| HCU limits and `computeTransactionHCU` | `contracts/scripts/hcu-report.ts` → `proofs/hcu.md` |
| Reorg guidance (> 95 blocks) | `MinesCore.REVEAL_DELAY_BLOCKS = 96` |
| `@fhevm/hardhat-plugin` 0.4.2 (mock + Sepolia) | tests and proof scripts |
| OpenZeppelin confidential contracts 0.5.3 (ERC-7984) and Zama's cUSDTMock | token flows |
| Zama relayer (testnet) + `@zama-fhe/sdk` | `web/` (encrypt, user and public decrypt), `/api/relayer` proxy |

## Run it yourself

You need: Sepolia ETH for the deployer, sponsor and keeper wallets (faucets), a Vercel account, an Upstash Redis
database, a Cloudflare Turnstile site, and an Etherscan API key. Copy `.env.example` to `.env` and fill it in. Never
commit `.env`.

```bash
pnpm i
```

```bash
pnpm deploy:sepolia
```

Web on Vercel: set the root directory to `web`, and the variables listed in `.env.example` (`SPONSOR_PK`,
`LAB_ATTACKER_PK`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `TURNSTILE_SECRET_KEY`,
`NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `GUEST_ETH_GRANT`, `ONBOARD_DAILY_ETH_BUDGET` and the `NEXT_PUBLIC_*` values).
Keeper: add `KEEPER_PK` and `SEPOLIA_RPC_URL` as GitHub Actions secrets; `.github/workflows/keeper.yml` runs every
10 minutes.

**Mainnet readiness (documented, not deployed):** switch the chain preset, put the relayer API key behind the
`/api/relayer` proxy, use the real cUSDT from the Wrappers Registry, and get gaming licences before any real-money
launch.

## Team and links

Built by Greg for the Zama Developer Program, Mainnet Season 5 (Confidential Gaming).
X post: X_POST_URL · Pitch: PITCH_URL · Technical walkthrough: TECH_URL
