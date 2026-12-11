# Blind Mines — latency (localhost MOCK — not representative of Sepolia)

Generated 2026-12-11T09:51:52.077Z by `pnpm latency` from 125 samples in `local/latency-samples.jsonl`.
"Click → result" = encrypt input (if any) + send tx + wait for 1 confirmation + user-decrypt the result via the relayer.
Measured from a script runner, not a browser: browser WASM encryption may add ~1 s.

| Action | samples | p50 | p95 | median encrypt | median tx | median decrypt |
|---|---|---|---|---|---|---|
| play | 30 | 0.1 s | 0.3 s | 0.0 s | 0.1 s | 0.0 s |
| quick | 27 | 0.3 s | 0.4 s | 0.0 s | 0.1 s | 0.1 s |
| reveal | 41 | 0.1 s | 0.3 s | 0.0 s | 0.0 s | 0.0 s |
| settle (cash-out / mine) | 27 | 0.1 s | 0.3 s | 0.0 s | 0.0 s | 0.0 s |
| ALL user actions | 125 | 0.1 s | 0.4 s | 0.0 s | 0.1 s | 0.0 s |
