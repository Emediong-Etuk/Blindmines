#!/usr/bin/env bash
# Static analysis of the deployable contracts with Slither, compiled straight from the files on disk.
# (The FHEVM Hardhat plugin rewrites ZamaConfig.sol's local-mock entry at compile time, so Hardhat's build
#  artifacts never match node_modules and Slither's --hardhat-ignore-compile mode refuses them.)
# Settings match hardhat.config.ts: solc 0.8.27, optimizer 200 runs, cancun, no via-IR.
set -euo pipefail
cd "$(dirname "$0")/.."
SOLC="${SOLC:-solc}"
REMAPS="@fhevm/=node_modules/@fhevm/ @openzeppelin/=node_modules/@openzeppelin/ @zama-fhe/=node_modules/@zama-fhe/ encrypted-types/=node_modules/encrypted-types/"
# pnpm links node_modules/* into the workspace store, so solc must be allowed to read the store too.
ALLOW="$(pwd),$(cd .. && pwd)/node_modules"
status=0
for f in contracts/BlindMines.sol contracts/NaiveMines.sol; do
  echo "=== $f"
  slither "$f" --solc "$SOLC" --solc-remaps "$REMAPS" \
    --solc-args "--optimize --optimize-runs 200 --evm-version cancun --allow-paths $ALLOW" \
    --config-file slither.config.json "$@" || status=$?
done
exit $status
