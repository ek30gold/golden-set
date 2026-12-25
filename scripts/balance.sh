#!/usr/bin/env bash
# Balance table for all four tour stops, run in parallel. N = matches per cell.
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
for i in 0 1 2 3; do STOP=$i N=${N:-20} npx vite-node scripts/balance.ts >"$tmp/$i" 2>&1 & done
wait
cat "$tmp/0"; for i in 1 2 3; do tail -n +2 "$tmp/$i"; done
rm -r "$tmp"
