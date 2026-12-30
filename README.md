<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/longfold-dark.svg">
    <img alt="Longfold" src="./assets/longfold.svg" width="370">
  </picture>
</h1>

<p align="center"><strong>Fold the context. Keep the thread.</strong></p>
<p align="center">Local context compaction for AI agents.</p>
<p align="center"><a href="README.it.md">Italiano</a></p>

**Longfold for [Pi](https://github.com/earendil-works/pi)** keeps long coding sessions moving. In the default fast mode, it builds a compact checkpoint from the original messages without asking an LLM to write a summary. The full history stays in Pi’s session file. The agent can search it or recover a specific entry by ID.

The `pi-longfold` package includes two independent extensions.

- **Context compaction** (`index.ts`) keeps user requests, constraints and selected evidence from messages and tool results. Large requests become labelled excerpts. Selection runs locally unless you configure [TypeSafe Jev](https://docs.typesafe.ai/introduction/quickstart), an optional service that receives up to one request per compaction.
- **Tool guards** (`loop-guard.ts`) stop a fourth identical call after three identical errors and provide `/loop-recover`. You can also filter stale `thinking` blocks for specific models.

## Install

Requires Node ≥ 22.19. Install Longfold from GitHub.

```sh
pi install git:github.com/maccagnit/longfold
```

To use a local checkout in place, run `pi install ./longfold`. To try Longfold once without changing settings, run `pi -e git:github.com/maccagnit/longfold`.

Both extensions are enabled after install. Toggle each one with `pi config` (select it, then press Space), then run `/reload` in open sessions.

**Use only one compactor.** Disable other compaction extensions (for example `billion-context`'s `pi-native.js`) before enabling `index.ts`. The extension stands down if it sees the `compress`/`decompress`/`acp_status` tools, but it can't detect every other compactor.

### Upgrading from Pi Jev Compact

Longfold is the same project. Keep only one copy enabled. If your installation tracks a Git tag, that tag still contains the original code. Use the current branch for the Longfold commands.

- Use `/longfold status` after reloading. The previous `/jev-compact` command still works as an alias.
- The extension reads `longfold.json` first and uses `pi-jev-compact.json` only if the new file is absent. It never rewrites either file.
- Existing sessions need no conversion. The tool name `jev_recall` and the session format identifier `pi-jev-compact/v1` stay unchanged so old checkpoints still work. Recall works locally without a Jev key.

For an existing Git clone, update its remote with `git remote set-url origin https://github.com/maccagnit/longfold.git`.

## Configuration

Everything is optional. With no configuration, the compactor runs in local mode and the loop guard filters no models.

### TypeSafe Jev key

The key is looked up at each compaction, in this order:

1. The `TYPESAFE_API_KEY` environment variable of the Pi process.
2. A key file: by default `~/.config/jev/typesafe.key`, or the path in `typesafeApiKeyFile` (config file below). The whole file is the key; surrounding whitespace is ignored.

A key file is the more reliable choice: it works in the TUI, in `pi -p`, and when Pi is started by another tool that doesn't inherit your shell's environment. On a new machine, creating the default file is all the setup needed. Keep it private:

```sh
mkdir -p ~/.config/jev && (umask 077 && printf '%s' 'YOUR_KEY' > ~/.config/jev/typesafe.key)
```

`/longfold status` shows where the key came from (`jevKey`: `env`, `file`, `none`, `file_empty` or `file_unreadable`). Each checkpoint records what happened in `details.metrics.jev`: `ok`, `missing_key`, `timeout`, `unavailable` or `input_budget`. Without a key, the extension keeps every selected excerpt (local mode).

### Config file

Path: `<Pi agent dir>/longfold.json`, normally `~/.pi/agent/longfold.json`; `PI_CODING_AGENT_DIR` moves it. It's read when the extension loads, so run `/reload` after editing it.

```json
{
  "typesafeApiKeyFile": "~/secrets/typesafe.key",
  "stripThinkingModels": ["my-llama-cpp/qwen*"]
}
```

| Key | Default | Meaning |
|---|---|---|
| `typesafeApiKeyFile` | `~/.config/jev/typesafe.key` | File holding the TypeSafe key, used when `TYPESAFE_API_KEY` is unset. `~` is expanded. A missing default file just means local mode. |
| `stripThinkingModels` | `[]` | `provider/model-id` patterns (`*` wildcard). For these models, the loop guard drops earlier `thinking` blocks from the request projection. The saved session is unchanged. This helped a local Qwen escape a 112-call retry loop (see [docs/INCIDENT-2026-10-04.md](docs/INCIDENT-2026-10-04.md)). |

A malformed file never stops Pi from starting: defaults apply, and `/longfold status` reports `configError`.

### Optional tool guards

The usual guard still stops a fourth identical failed call. The three optional guards in `longfold.json` default to empty lists. The example below uses the guard options introduced in **0.3.4**. Replace the sample names with the exact names reported by Pi.

```json
{
  "guardModels": ["local/first", "remote/second"],
  "staticReadTools": ["read_snapshot", "mcp", "jev_recall"],
  "permanentErrors": [
    { "tool": "mcp", "mcpError": "tool_not_found", "maxFailures": 2 },
    { "tool": "preview_patch", "message": "Snapshot expired", "scope": ["snapshotId"], "maxFailures": 2 }
  ],
  "parameterGuard": [
    { "tool": "mcp", "field": "tool" },
    { "tool": "mcp", "mcpTool": "lookup", "field": "reference" },
    { "tool": "search_mail", "field": "subject" }
  ]
}
```

- `staticReadTools` stops a fourth identical read after three consecutive, matching successful results. Use it only for immutable data. Exclude status checks and live files.
- `permanentErrors` counts exact error messages for the same tool and the same top-level scope values, even if other arguments change. The limit is 1–3 failures, with a default of 2. A success on that tool resets the count.
- `parameterGuard` blocks a trailing `</parameter>` or `</parameter` on a separate line in a single-line field. The model can correct it once. A second invalid attempt stops the turn. The guard never edits input.

`guardModels` selects exact `provider/model-id` pairs for these three guards at each call. Omit it to use configured rules on all models. An empty list turns them off. The baseline failure guard and `stripThinkingModels` keep their own behavior.

When using **pi-mcp-adapter**, `mcp` serves many operations. Only successful `describe` and `instructions` requests count as static. Calls, searches and polling can repeat. For `jev_recall`, only reading an entry by ID counts. Remove `mcp` from `staticReadTools` before downgrading to 0.3.3, which treats the whole gateway as a single tool.

The `mcpError` rule accepts `tool_not_found`, `server_not_found` or `server_disabled` from the adapter's structured result. It tracks the operation, requested name and server. A corrected name or different server gets a fresh attempt. Use `mcpTool` to check a single field inside the selected tool's `args` object or JSON string. Free-form content and nested tool calls are left alone.

The rules apply to the current user turn. Run `/reload` after editing the file. The `guards` section of `/longfold status` shows the model match and configured rule counts.

### Pi's own compaction settings

Ordinary compaction keeps Pi's trigger and boundary: it compacts when context exceeds `contextWindow − compaction.reserveTokens` (default 16,384), and keeps the last `compaction.keepRecentTokens` (default 20,000). For a 98,304-token window that means compacting at about 82k and resuming at about 25–35k (system prompt, tools, checkpoint and recent tail). For smaller windows, lower `keepRecentTokens` in `settings.json`, for example to 8000 for a 64k window.

## Commands and tool

```text
/longfold status       version, mode, key source, conflicts, metrics of the last checkpoint
/longfold fast         default: extractive checkpoint, no generative call
/longfold summary      add one bounded summary call to the active model (falls back to fast)
/longfold off          hand compaction back to Pi for this process (on re-enables)
/longfold init         one-off rescue of an already oversized session (see below)
/compact               Pi's normal command; uses the Longfold checkpoint while enabled
/loop-recover          continue from before a repeated-failure loop, in a preserved copy
```

The model gets one tool, `jev_recall`. It takes `query` (case-insensitive substring, 6 matches per page) or `id` (the raw entry, in 4,000-character pages), plus `offset` for paging. It works on the current branch, also after reopening a session.

## How a compaction works

1. Pi's `session_before_compact` hook supplies the messages to replace and the boundary. Pi chooses the boundary, so tool calls and their results stay together.
2. User requests in the replaced span are pinned verbatim and carried across later compactions, newest last, while they total ≤ 6,000 estimated tokens. Beyond that they're bounded (0.3.1): requests with marker lines keep those lines first, so early facts aren't evicted by later chatter. Each request keeps its complete lines that start with NOTE, CORRECTION, IMPORTANT, must, never, do not, TODO and similar markers. The newest requests then get their first and last lines, or their full text, within 6,000 estimated tokens. Excerpts are labelled with the source entry id. Requests that don't fit are counted, and stay reachable through `jev_recall`.
3. Up to 8 evidence excerpts (complete lines, ≤ 800 characters each) are chosen locally: recent material, matches with the current request, errors and decisions.
4. With a key, Jev classifies each excerpt as KEEP / SUMMARIZE / ARCHIVE / UNCERTAIN. ARCHIVE is applied only at probability ≥ 0.9. Only the shortened current request and the excerpts are sent, after best-effort credential redaction (PEM keys, bearer/basic auth, `key/token/password/secret` assignments including JSON, `sk-`/`ts_`, AWS, GitHub, Slack, Google keys, JWTs, URL credentials). This is not a DLP guarantee.
5. The checkpoint targets 2,400 estimated tokens (UTF-8 bytes / 3, about 25% above real tokens for code). It may grow to carry the user requests or an earlier summary intact (about 7.7k at most in the stress test), but it must always free ≥ 512 tokens and ≥ 30% of the span it replaces.
6. If no valid checkpoint can be built (for example too little to reclaim) or the extension fails, Pi's native compaction runs in the same request. Only a user abort cancels. Each fall-through is saved in the session as a `pi-jev-compact-fallback` custom entry (not sent to the model) with the reason, because notices aren't visible in `pi -p`.

### `/longfold init`

This is a one-off rescue for a session that is already too large. It makes two local passes (no API calls) and builds a fragment checkpoint aimed at 45% of the window. It then writes it into a **copy** of the session and switches to it; the original stays in `/resume`. It needs a saved session, an idle agent and a model with a known context window. It uses Pi's internal `prepareCompaction` (`dist/core/compaction/compaction.js`), which isn't part of the public API: a future Pi release may break `init` without affecting ordinary compaction.

## Known limits

- An extractive checkpoint loses active context. The originals can be recovered, but the model has to ask for them.
- Unmarked details in old user requests can leave the checkpoint once the 6,000-token pin cap is reached; they stay recoverable through `jev_recall`.
- `summary` mode has never produced an accepted summary from a local Qwen within its 20 s limit. Keep `fast` unless your model is fast.
- Deleting the session file deletes the recoverable originals. `--no-session` sessions keep them only in memory.
- Before the rename, the 0.3.x series was verified on Pi 1.4.0 and earlier releases on 0.87.1 and 1.0.2. The offline tests for 0.3.4 ran on macOS with Pi 1.12.0 and Windows with Pi 1.5.2. Linux remains unverified.

## Development

### Language support

Compaction uses all dictionaries in [languages/](languages/) together, so one conversation can mix languages. To add a language, create a JSON file, register it in [languages/index.ts](languages/index.ts) and add examples under [test/fixtures/](test/fixtures/). Keep code, comments and test descriptions in English.

- `pin` lists phrases that flag important user instructions. Matching uses the existing JavaScript word boundaries.
- `init`, `excerpt` and `candidate` provide substring hints for initial recovery, excerpt selection and ranking. Omit unused lists.

Entries are case-insensitive literal strings. Spaces inside a string are significant. The extension compiles these rules once when the module loads.

### Tests

```sh
npm test                                   # unit tests, no network
PI_PACKAGE_DIR="$(npm root -g)/@earendil-works/pi-coding-agent" npm run test:integration
TYPESAFE_API_KEY=... npm run test:live     # synthetic data only; sends to TypeSafe
```

`PI_PACKAGE_DIR` points at the installed Pi. The tests run against a temporary Pi agent dir, never your real config or key file. `bench/` holds the long-session benchmark ([bench/README.md](bench/README.md)). Measurement history: [docs/VALIDATION.md](docs/VALIDATION.md) and [docs/REVIEW-2026-10-29.md](docs/REVIEW-2026-10-29.md).

## License

MIT, see [LICENSE](LICENSE).
