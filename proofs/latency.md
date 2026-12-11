# Blind Mines — latency (Ethereum Sepolia)

Generated 2026-12-11T18:35:56.035Z by `pnpm latency` from 148 samples in `proofs/latency-samples.jsonl`.
"Click → result" = encrypt input (if any) + send tx + wait for 1 confirmation + user-decrypt the result via the relayer.
Measured from a script runner, not a browser: browser WASM encryption may add ~1 s.

## `sepolia:e2e`: up to 10 players acting at the same time

| Action | samples | p50 | p95 | median encrypt | median tx | median decrypt |
|---|---|---|---|---|---|---|
| play | 38 | 55.9 s | 88.1 s | 23.3 s | 24.0 s | — |
| quick | 35 | 68.8 s | 121.0 s | 22.8 s | 24.4 s | 13.0 s |
| settle (cash-out / mine) | 25 | 37.3 s | 59.2 s | — | 23.1 s | 13.2 s |
| reveal | 50 | 36.7 s | 69.1 s | — | 23.8 s | 13.1 s |
| ALL user actions | 148 | 48.2 s | 97.1 s | — | 23.9 s | 11.8 s |
