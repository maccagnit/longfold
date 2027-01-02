# Longfold session benchmarks

For a deterministic, fully local study of up to 40 consecutive compactions, see [Memory retention](memory/README.md). It requires Node only and uses synthetic histories without Pi, a model or network access.

`lctest.py` (Python 3, standard library only) measures whether planted facts survive compaction.

- `session --pi`: 24 user turns of about 6,000 tokens of real Python stdlib source, sent through `pi -p` into one saved session. 12 access codes are planted as `# NOTE:` lines in turns 1–8, and 4 of them are changed by `# CORRECTION:` lines in turns 12–16. A final turn asks for every current code as JSON; the score is exact matches and stale (pre-correction) answers. The total is about 150k tokens, so a 98k window compacts 2–3 times.
- `session` without `--pi`: the same conversation over raw HTTP, with no compaction (a control that overflows).
- `needle`: one large prompt at several sizes; checks recall and prefill speed.

The benchmark model gets no built-in tools and no MCP (`--no-builtin-tools --no-mcp`), so it can't run commands. Pass the extension set under test with `--pi-args`. `--no-extensions` keeps other installed packages, such as memory extensions that write to their own stores, out of the measurement.

```sh
cd /some/output/dir   # results/ and pi-sessions/ are created here
M=provider/model-id
R=/path/to/longfold
COMMON="--no-skills --no-context-files --no-prompt-templates"
# Pi native compaction only (loop guard kept for parity)
python3 -I $R/bench/lctest.py session --pi --pi-model $M --name native --run-id native-1 \
  --pi-args "--no-extensions -e $R/loop-guard.ts $COMMON"
# Longfold for Pi. Local selection is the default. Keep jevEnabled false for this run.
python3 -I $R/bench/lctest.py session --pi --pi-model $M --name longfold --run-id longfold-1 \
  --pi-args "--no-extensions -e $R/index.ts -e $R/loop-guard.ts $COMMON"
```

Use a new `--run-id` each time: it names the Pi session. Run one job at a time if the model server has a single slot. Afterwards, check the mode each compaction actually ran in from the session file, not from the score. Look at `fromHook`, `details.engine`, `details.metrics.selector`, and `longfold-fallback` custom entries.

Raw modes need `--base` and `--model` (or `LCTEST_BASE`/`LCTEST_MODEL`). They use `LCTEST_API_KEY`, or the key of `--auth-provider` in `~/.pi/agent/auth.json`.

For comparisons with older versions, isolate credentials too. Versions through 0.4.1 can use Jev automatically when an environment key or key file is present. For a hosted comparison, explicitly enable Jev on the current version and verify `selector` is `ok` in each arm. Keep timeouts and local fallbacks separate.

## Coding-session benchmark

`codesession.py` checks memory of the model's *own* work. It clones a real repository into a temporary folder and runs exploration, user rules, edits (one is designed to fail) and more reading through `pi -p` with file tools only, no `bash`. Then it deletes the clone and asks three JSON quiz turns: own edits, explored facts, user rules plus a summary. The task text and answer key target Progetto-AI-Trading (`dev`); adapt `EXPLORE`/`EDITS`/`EXPLORED_KEY` for another repository. Pi is run with `--no-approve`, so a repository's own `.mcp.json`/`.claude` can't trigger an interactive trust prompt.

```sh
python3 -I $R/bench/codesession.py --repo /path/to/repo --name code_longfold --run-id code-longfold-1 --pi-model $M \
  --workdir /tmp/clones --pi-args "--no-extensions -e '$R/index.ts' -e '$R/loop-guard.ts' $COMMON"
```

Check the own-work answers against the saved `diff` in `results/<name>.json`. The automatic key handles one added `Field` and one `def`, so it can misread richer edits.

## Comparing a change against v0.3.1

`compare-ranking.sh provider/model-id [--with-native]` runs `longrun.py --plain-facts` for v0.3.1 (extracted from its git tag) and then for the working tree, one after the other. Facts carry no NOTE/CORRECTION markers. Each quiz runs first with all tools disabled, then with file reads and the tested extension's recall tool enabled. The script reads the historical tool name from the tag and uses `longfold_recall` for the working tree. Native Pi gets file reads only. It writes `results/rank_<arm>.json`, `results/rank_<arm>_growth.json` and `logs_rank_<arm>.txt`. With `--with-native`, expect about 80 minutes on a 27B local model, or about 55 without.
