# Video scripts

Two videos, each **3:00 or shorter**. Program rule: the pitch is a **real person**. Record your own face and/or
voice; no AI-generated video or voice. Everything on screen is the live Sepolia site and real transactions.

**Before recording**
- Use a fresh browser profile (no extensions, 1440×900 window, 100 % zoom, dark OS theme).
- Warm up once: play one round as a guest so the relayer and RPC are hot, then clear site data and start again.
- Sepolia transactions take about 12 s or more. Record the waits and cut them in the edit; never speed up a
  transaction result to look faster than it was without a caption saying "sped up".
- The presentation script drives the real UI at a readable pace if you'd rather not click by hand:

```bash
pnpm --filter web exec playwright install chromium
```

```bash
PRESENT_PACE=1800 pnpm --filter web present https://YOUR-SITE
```

  `PRESENT_ONLY=quick`, `classic` or `tour` records one segment at a time. If a Turnstile check appears, tick it.
- Numbers to quote come from `proofs/`. The ones below were measured; re-read the files on recording day in case
  later runs changed them.

| Number used in the videos | Value | Source |
|---|---|---|
| Unfunded attacker wallet | 0.000001 cUSDT | `proofs/exploit-results.json` → `summary.unfundedBets.attackerStart` |
| Rounds, requested stake | 20 Quick rounds × 100 cUSDT | same, `rounds`, `requestedPerRound` |
| NaiveMines: attacker wins / net | 9 wins / +197.999572 cUSDT | same, `naiveWins`, `naiveAttackerNet` |
| BlindMines: attacker wins / net | 8 "wins" / **0** | same, `blindWins`, `blindAttackerNet` |
| Phantom payouts (won, paid 0) | Naive 1 of 1 · Blind 0 | same, `phantomPayouts` |
| HCU of a Quick play | 4,275,322–4,387,322 global (≤ 21.9 % of 20M) / 1,857,000 depth (37.1 % of 5M) | `proofs/hcu.md` |
| Latency p50 / p95 | see `proofs/latency.json` | `pnpm latency` |

---

## Video 1: Pitch (user, problem), ≤ 3:00

| Time | Shot | Say (in your own words) | On-screen caption |
|---|---|---|---|
| 0:00–0:15 | You on camera | "In every online Mines game, someone knows where the mines are. On Blind Mines, nobody does." | **Blind Mines** · confidential Mines on Zama |
| 0:15–0:45 | You on camera, then the Exploit Lab card | "Crypto casino players are told 'provably fair', but the server still knows the board. And when you move a game onto confidential tokens, there's a new trap: a cUSDT transfer that's bigger than your balance doesn't fail. It confirms and moves zero. A naive game takes that as a bet. We replayed it on Sepolia: a wallet holding 0.000001 cUSDT placed 20 bets of 100 and walked away with 198 cUSDT." | ERC-7984: short balance → transfer of **0**, no revert · Naive game: 0.000001 → +197.999572 cUSDT in 20 rounds |
| 0:45–1:05 | Screen: home → **Play instantly — no wallet** | "No wallet, no faucet. One click makes a testnet guest wallet and funds it." | Guest wallet · Sepolia · zero popups |
| 1:05–1:25 | Screen: `/play`, Quick (1 tx), pick 3 tiles, **Play 3 tiles · 1 cUSDT** | "My stake is encrypted in the browser. The board is generated encrypted inside this transaction. Bet, reveal and settle, all in one transaction." | Stake encrypted client-side · board sealed on-chain |
| 1:25–1:45 | Screen: Classic → **Bet** → reveal → **Cash out** (or a mine hit) | "Classic mode: open tiles one at a time and cash out when you like. Only I can decrypt my result." | Each reveal = 1 encrypted comparison |
| 1:45–2:20 | Screen: `/verify`, then one round's page | "Who could see my board while I played? Nobody. Not me, not the house, not us. Here's the proof: no ACL grant on the live board, published 96 blocks after settlement so a reorg can't leak it, and attested on-chain with the KMS signatures." | Sealed ✓ · No ACL key ✓ · 96-block delay ✓ · KMS proof ✓ |
| 2:20–2:45 | Screen: `/lab` | "Same attack, two contracts. The naive version pays the 0.000001 wallet. Blind Mines pays zero, because it pays on what it actually received and reserves the max win before the bet." | Naive: +197.999572 · Blind: **0** |
| 2:45–3:00 | You on camera, site URL | "Blind Mines: a casino game where nobody holds the keys to the board. Play it now on Sepolia, no wallet needed." | YOUR-SITE · built on Zama FHEVM |

---

## Video 2: Technical walkthrough, ≤ 3:00

| Time | Shot | Say | On-screen |
|---|---|---|---|
| 0:00–0:20 | `/how-it-works` architecture diagram | "Browser encrypts the stake with the Zama SDK, the relayer passes the input proof, BlindMines runs on Sepolia FHEVM, a keeper publishes and attests boards." | Browser → relayer → BlindMines → keeper |
| 0:20–0:55 | Code: `play` in `contracts/contracts/MinesCore.sol`, then `_openStake` in `BlindMines.sol` | "Four fixes in the money path, `_openStake`. One: we pull the stake and keep the *transferred* handle, not the requested one; a short balance becomes a zero stake. Two: a stake above the cap becomes zero before anything is multiplied, because FHE math wraps silently. Three: reserve the maximum net win from the free pool in the same transaction; if it isn't covered, the stake is refunded in that transaction. Four: an encrypted error code tells the player why, without leaking it to anyone else." | silent-zero fix · clamp · reservation · encrypted error |
| 0:55–1:15 | Code: `reveal` | "The board is one encrypted 32-bit word. A reveal is a bitmask AND: one FHE comparison whether you open 1 tile or 10, so the cost is constant." | Measured: reveal = 140,002 HCU for 1 tile or 10 · Quick play ≤ 4,387,322 (limit 20M) |
| 1:15–1:35 | Code: `settle` | "Settlement pays from the stake plus the reserved win and returns the rest to the pool. The fuzz test checks after every random action that the game's balance equals pool plus everything still in escrow." | invariant: game balance = pool + Σ (stake + reserved win) |
| 1:35–2:00 | Code: `publishBoard` / `attestBoard`, then an Etherscan tx | "After settlement, the keeper waits 96 blocks, more than Zama's 95-block guidance for reorgs, then makes the board publicly decryptable and posts the decrypted board with `checkSignatures`, so the KMS proof is verified on-chain." | 96 blocks ≈ 19 min · `FHE.checkSignatures` |
| 2:00–2:30 | Terminal: `pnpm verify` | "Anyone can re-check every round without a wallet: sealed board, no ACL leaks on live boards, the delay, the KMS proof, the payout." | link to `proofs/verify-*.json` |
| 2:30–2:50 | `docs/TESTING_REPORT.md` | "Tests: 100 % line and branch coverage on BlindMines and MinesCore, invariant fuzzing, the exploit replay on Sepolia, HCU per function, latency, and Slither with every finding explained." | coverage · fuzz · exploit · HCU · latency |
| 2:50–3:00 | README limitations section | "Limits, honestly: we trust Zama's protocol, a reveal result can leak one bit on a natural reorg, and this is testnet only." | Honest limitations → README |

---

## Shot list and capture tips

- Record the screen at 1440×900, 30 fps. Keep the cursor still while you talk.
- Code shots: open the file in your editor with a large font (18 pt+), highlight the lines as you speak.
- Etherscan shots: open the `play` and `attestBoard` transactions linked from `/verify/[id]`.
- Export at 1080p; upload to YouTube (unlisted is fine) and set `NEXT_PUBLIC_PITCH_VIDEO_URL` and
  `NEXT_PUBLIC_TECH_VIDEO_URL` in Vercel, then redeploy. The site embeds them on `/`, `/videos` and `/how-it-works`.
