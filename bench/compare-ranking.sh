#!/bin/sh
# Compare v0.3.1 with the working tree using unmarked facts on one GPU at a time.
# Usage: bench/compare-ranking.sh provider/model-id [--with-native]
# v0.3.1 uses any available key automatically. Isolate keys for a local comparison.
# For Jev in both arms, set TYPESAFE_API_KEY and enable jevEnabled in longfold.json.
set -eu
MODEL=${1:?usage: compare-ranking.sh provider/model-id [--with-native]}
REPO=$(cd "$(dirname "$0")/.." && pwd)
WORK=$(mktemp -d "${TMPDIR:-/tmp}/longfold-ranking.XXXXXX")
BEFORE="$WORK/v0.3.1"
mkdir -p "$BEFORE" "$WORK/clones"
git -C "$REPO" archive v0.3.1 | tar -x -C "$BEFORE"
# The historical tag registers a different tool. Use its actual name for that arm only.
BEFORE_TOOL=$(sed -n 's/^[[:space:]]*name: "\([a-z_]*_recall\)",.*/\1/p' "$BEFORE/index.ts")
test -n "$BEFORE_TOOL"
TS=$(date +%H%M)
COMMON="--no-skills --no-context-files --no-prompt-templates"
cd "$REPO/bench"
run() { # name, extension flags, recall tool
  echo "== $1 $(date +%H:%M)"
  python3 -I longrun.py --plain-facts --name "rank_$1" --run-id "rank-$1-$TS" --pi-model "$MODEL" --workdir "$WORK/clones" \
    --recall-tool "$3" --pi-args "--no-extensions $2 $COMMON" 2>&1 | tee "logs_rank_$1.txt" | grep -E '^quiz' || true
  node "$REPO/scripts/compaction-growth.mjs" "$(ls pi-sessions/*"rank-$1-$TS"*.jsonl)" > "results/rank_$1_growth.json"
}
run before "-e '$BEFORE/index.ts' -e '$BEFORE/loop-guard.ts'" "$BEFORE_TOOL"
run after "-e '$REPO/index.ts' -e '$REPO/loop-guard.ts'" longfold_recall
[ "${2:-}" = "--with-native" ] && run native "-e '$REPO/loop-guard.ts'" ""
rm -rf "$WORK"
echo "done $(date +%H:%M); results in bench/results/rank_*.json"
