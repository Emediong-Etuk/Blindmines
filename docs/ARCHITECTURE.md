# Blind Mines — Architecture

## Docs and versions followed

| Item | Version / source |
|---|---|
| Zama docs | Zama Protocol **Solidity guides v0.11** (docs.zama.org), read 2026-12-11: FHE library, ACL, reorg handling, HCU limits, public decryption + `FHE.checkSignatures`, error-handling pattern, Sepolia contract addresses |
| `@fhevm/solidity` | **0.11.1** (exact pin) |
| `@fhevm/hardhat-plugin` / `@fhevm/mock-utils` | 0.4.2 / 0.4.2 |
| `@openzeppelin/confidential-contracts` | 0.5.3 (ERC-7984) |
| `@openzeppelin/contracts` | 5.6.1 |
| `@zama-fhe/relayer-sdk` | 0.4.1 (contracts scripts), 0.4.5 (keeper) |
| Hardhat / ethers / hardhat-deploy | 2.28.6 / 6.16.0 / 0.11.45 |
| Solidity | 0.8.27, EVM `cancun`, optimizer 200 runs, `bytecodeHash: none` |
| Template | `zama-ai/fhevm-hardhat-template` @ `ec84e1aa` |

FHEVM Sepolia addresses come from `ZamaEthereumConfig` in `@fhevm/solidity` 0.11.1 and match the docs:
ACL `0xf0Ffdc93b7E186bC2f8CB3dAA75D86d1930A433D`, FHEVMExecutor `0x92C920834Ec8941d2C77D188936E1f7A6f49c127`,
KMSVerifier `0xbE0E383937d564D7FF0BC3b46c51f0bF8d5C311A`.

Token: the official **cUSDTMock** `0x4E7B06D78965594eB5EF5414c357ca21E1554491`. It is an upgradeable proxy whose implementation
is `0xAe37b998d453E1FaBE85DD46cf04295ca4A3af04`. Its `decimals()` is 6 and its underlying USDTMock is
`0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0`. We probed every required selector (`confidentialTransferFrom`,
`confidentialTransfer`, `setOperator`, `isOperator`, `wrap`, `confidentialBalanceOf`) on-chain. Result:
[`proofs/token-probe.json`](../proofs/token-probe.json).

## System

```
 Browser (Next.js)                Server (Vercel API routes)        Ethereum Sepolia
 guest burner / RainbowKit  ──▶   /api/onboard  /api/topup     ──▶  cUSDTMock (ERC-7984)
 Zama SDK (WASM, worker)          /api/relayer/[chainId] proxy      BlindMines  (the game)
  encrypt stake, user-decrypt     /api/rounds (index cache)         NaiveMines  (vulnerable control)
  public-decrypt boards                                              FHEVM ACL / KMSVerifier
                                  keeper (GH Actions, 10 min) ─────▶ settle idle · publish · attest
```

## Contracts

```
contracts/contracts/
  MinesCore.sol        abstract: rounds, board, reveal, settle, publish, attest, views, pause, ownership
  BlindMines.sol       MinesCore + correct money flows (pull `sent`, clamp, reserve, refund, constant shape)
  NaiveMines.sol       MinesCore + the naive money flows (INTENTIONALLY VULNERABLE, Exploit Lab only)
  lib/MinesMath.sol    level params, multQ16 tables (Q16), popcount, BOARD_MASK
  lib/MinesBoard.sol   board = AND of 1–3 randEuint32, masked to 25 bits
  test/*.sol           mocks + harnesses (never deployed to Sepolia)
```

The two games share all game logic through `MinesCore`. They differ only in the two hooks that move money,
`_openStake` and `_closeStake`, so the Exploit Lab compares exactly the money handling and nothing else.

### Round state machine

```
NONE ──play──▶ ACTIVE ──reveal*──▶ ACTIVE ──settle──▶ SETTLED ──(>96 blocks) publishBoard──▶ PUBLISHED ──attestBoard(KMS proof)──▶ ATTESTED
                 │   (player; or anyone after 30 min idle)                                                       │
                 └── Quick mode: play+reveal+settle in one tx                                                     └── plaintext stats updated
```

### Board

- `CALM`: AND of 3 random words, p = 1/8 per tile. `CLASSIC`: AND of 2 words, p = 1/4. `WILD`: 1 word, p = 1/2.
- Mines are i.i.d. per tile, so there is no fixed mine count. A tile is safe with probability `d/n`
  (CALM 7/8, CLASSIC 3/4, WILD 1/2). The multiplier for k safe tiles is `multQ16(k) = floor(99·2^16·n^k / (100·d^k))`,
  so RTP is ≤ 99% for every k (see `MinesMath`; the tables match the build prompt exactly).
- ACL: `FHE.allowThis(board)` is the **only** grant a board gets while it is live. CI enforces this with
  `scripts/check-no-board-allow.mjs`.
- `reveal(tiles)` costs the same for any number of tiles: `hit = (board & tiles) != 0` is one scalar AND plus one comparison.

### Money flows (BlindMines)

| Step | What | Why |
|---|---|---|
| pull | `sent = token.confidentialTransferFrom(msg.sender, game, requested)` | from `msg.sender` only |
| funded | `sent > 0` | ERC-7984 silent zero: a short balance moves 0 without reverting |
| clamp | `s = sent ≤ MAX_STAKE ? sent : 0` | stops `FHE.mul` from wrapping (silent overflow) |
| reserve | `netLiab = (s·(maxMult−1))>>16`, `covered = netLiab ≤ pool` | no phantom payouts: max win is reserved at bet time |
| accept | `stake = ok ? s : 0`, `locked = ok ? netLiab : 0`, `pool −= locked` | |
| refund | `transfer(player, ok ? 0 : sent)` always | constant shape, same tx |
| error | `lastError = 1/2/3/0` (encrypted, player-readable) | Zama error-handling pattern |
| settle | `payout = alive ? (stake·m)>>16 : 0`, `pool += stake + locked − payout`, always transfer | `payout ≤ stake + locked` holds exactly (proof in NatSpec) |

Escrow invariant (tested in a 520-action fuzz loop): `balanceOf(game) == pool + Σ(stake + locked)` over ACTIVE rounds.

### Off-chain

- **keeper/** (`runKeeperOnce`): settles idle rounds, publishes boards past `settledBlock + 96`, then public-decrypts
  through the relayer and calls `attestBoard`. It is idempotent and logs to `proofs/keeper-runs.jsonl`.
- **shared/**: the TypeScript mirror of the math (`multQ16`, tables, payout), the statistics (Wilson, chi-square), and
  `auditRound()`. The CLI verifier, the keeper and the web `/verify` page all use the same `auditRound()`.
- **contracts/scripts/**: proof scripts that write to `proofs/` (see the README). Each scripted transaction appends to
  `proofs/sepolia-runs.jsonl`.

## Deviations from build prompt

1. **`@fhevm/solidity` 0.11.1, not the npm latest (0.13.x).** OZ confidential-contracts 0.5.3 pins 0.11.1 and
   `@fhevm/hardhat-plugin` 0.4.2 peers on `^0.11.1`, so the template's line is the consistent set. We therefore follow the
   v0.11 docs. The FHE API we use (`fromExternal`, `randEuint32`, `select`, `makePubliclyDecryptable`, `checkSignatures`,
   `toBytes32`) and the Sepolia addresses are the same in those docs.
2. **"Never-initialized balance → `ERC7984ZeroBalance` revert" does not happen in OZ 0.5.3.** `_update` calls
   `FHESafeMath.tryDecrease` on the uninitialized balance, which returns `success = (delta == 0)`. So a wallet that never
   held cUSDT takes the same silent-zero path as a short one. The test documents this
   (`never-initialized balance: OZ 0.5.3 takes the same silent-zero path`), and BlindMines handles it like any unfunded bet.
3. **Shared base contract.** `MinesCore` holds everything except money movement. This keeps the control identical in
   game logic and is not an extra admin surface.
4. **Stats struct.** In addition to rounds/tiles/mines/wins we record `revealedTiles` and `revealedMines`. That is the
   observed mine rate on tiles players actually opened, the number a skeptic cares about.
5. **`BoardAttested.multQ16` is 0 for a lost round** (the multiplier actually earned). `RoundSettled` also carries the
   multiplier for `clicks`.
6. **`RoundStarted` adds a `quick` flag.** It costs nothing and saves the index a lookup.
7. **Quick mode is always one transaction.** The measured depth is 1.857M HCU (37% of the 5M limit) even with kMax
   tiles, so the 2-tx split fallback is not needed ([`proofs/hcu.md`](../proofs/hcu.md)).
8. **`renounceOwnership` is disabled** (reverts). Renouncing would strand the pool. `_transferOwnership` re-grants the
   pool handle to the new owner.
9. **Hardhat proxy.** Hardhat's HTTP client only reads lowercase `http_proxy`. The config maps `HTTPS_PROXY` onto it so
   it works in proxied CI and sandboxes. It has no effect elsewhere.
10. **Local runs of the proof scripts use a `hardhat node` (localhost) mock.** The FHEVM mock only exists under
    `hardhat test` or a running node. All mock outputs go to `proofs/local/` and are labelled MOCK. Sepolia outputs go to
    `proofs/`.
11. **Script actors are derived wallets.** e2e/exploit players are `keccak256(DEPLOYER_PK ‖ label)` wallets topped up by
    the deployer, so a run needs only one funded key and the actors can be reproduced. The keys are never written to disk.
12. **Exploit Part A forwards loot.** After each Naive "free win" the attacker forwards everything above its 1-unit
    balance to a separate loot wallet, so each of the N attempts really starts unfunded.
