#!/bin/sh
# Before/after benchmark for Jev ranking: v0.3.1 (local pin rules) vs the working tree (Jev ranks
# pins and evidence), on bench/longrun.py with unmarked facts. Strictly sequential: one GPU job.
# Usage: bench/compare-ranking.sh provider/model-id [--with-native]
# Needs a TypeSafe key (TYPESAFE_API_KEY or ~/.config/jev/typesafe.key) for both Jev arms.
set -eu
MODEL=${1:?usage: compare-ranking.sh provider/model-id [--with-native]}
REPO=$(cd "$(dirname "$0")/.." && pwd)
WORK=$(mktemp -d "${TMPDIR:-/tmp}/jev-ranking.XXXXXX")
BEFORE="$WORK/v0.3.1"
mkdir -p "$BEFORE" "$WORK/clones"
git -C "$REPO" archive v0.3.1 | tar -x -C "$BEFORE"
TS=$(date +%H%M)
COMMON="--no-skills --no-context-files --no-prompt-templates"
cd "$REPO/bench"
run() { # name, extension dir, extra -e flags
  echo "== $1 $(date +%H:%M)"
  python3 -I longrun.py --plain-facts --name "rank_$1" --run-id "rank-$1-$TS" --pi-model "$MODEL" --workdir "$WORK/clones" \
    --pi-args "--no-extensions $2 $COMMON" 2>&1 | tee "logs_rank_$1.txt" | grep -E '^quiz' || true
  node "$REPO/scripts/compaction-growth.mjs" "$(ls pi-sessions/*"rank-$1-$TS"*.jsonl)" > "results/rank_$1_growth.json"
}
run before "-e '$BEFORE/index.ts' -e '$BEFORE/loop-guard.ts'"
run after "-e '$REPO/index.ts' -e '$REPO/loop-guard.ts'"
[ "${2:-}" = "--with-native" ] && run native "-e '$REPO/loop-guard.ts'"
rm -rf "$WORK"
echo "done $(date +%H:%M); results in bench/results/rank_*.json"
