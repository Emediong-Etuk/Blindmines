# Blind Mines

**A game of Mines on a blockchain where nobody can see the board, not even the house.**

You pick tiles and hope to avoid the mines. The board is created encrypted and stays encrypted while you play, using Zama's FHEVM, which lets a contract do maths on data it can't read. It runs on the Sepolia test network with test money only.

> **Where the code is.** The project is complete on the [`claude/friendly-pascal-xfd6i2`](https://github.com/Emediong-Etuk/Blindmines/tree/claude/friendly-pascal-xfd6i2) branch and hasn't been merged into `main` yet. That branch has the full technical README, setup steps and proof files.

## The problem

On a normal blockchain, a hidden board can't really be hidden, because anyone can read a contract's storage. Encryption fixes that but brings a new trap. With confidential tokens, sending more than you have doesn't fail. It succeeds and moves **zero**. A game that trusts the amount *requested* will accept bets that were never paid.

To show this, the project includes a deliberately weak version called NaiveMines. On Sepolia, a wallet holding almost nothing placed 20 bets of 100 cUSDT:

| Contract | What the empty wallet gained |
| --- | --- |
| NaiveMines | about 198 cUSDT |
| Blind Mines | 0 |

## How it works

- **The stake is what arrived,** not what was asked for.
- **The largest possible win is set aside** when the bet is placed. If the pool can't cover it, the bet is refunded in the same transaction.
- **The board is published after the round,** once enough blocks have passed, so anyone can check that it was fair.

## How it was built

**1. Two contracts side by side.** Blind Mines and the weak version were written together, so every attack could be tried on both.

**2. Cheap encrypted maths.** Work on encrypted data is expensive. The board is stored as one encrypted number, so checking one tile costs the same as checking ten.

**3. Tests and proof scripts.** Local tests came first. Scripts then ran the attack and full games on Sepolia, saving every transaction.

**4. The game.** The website creates a test wallet in the browser and funds it, so there is nothing to install. It also has a page to verify past rounds.

**5. Fixing it on a real network.** Sepolia's servers sometimes returned old data, so the code now waits for up-to-date answers and retries safely. The final run completed 64 of 64 rounds.

**6. Measuring.** The project recorded speed, cost and fairness across 144 rounds, including one result outside its expected range.

## Run the tests

You need Node.js 22 and pnpm 10.

```bash
git clone -b claude/friendly-pascal-xfd6i2 https://github.com/Emediong-Etuk/Blindmines.git
cd Blindmines
pnpm install
pnpm test
```

To check every finished round on Sepolia without a wallet, run `pnpm verify`.

## Contracts on Sepolia

| Contract | Address |
| --- | --- |
| Blind Mines | [`0xDDd5442Fdd125459a4f27135CD3bC65F8bbb7428`](https://sepolia.etherscan.io/address/0xDDd5442Fdd125459a4f27135CD3bC65F8bbb7428#code) |
| NaiveMines (weak on purpose) | [`0xacad23EfA09D2f90b21fe2A189e86F0a519c41E0`](https://sepolia.etherscan.io/address/0xacad23EfA09D2f90b21fe2A189e86F0a519c41E0#code) |
