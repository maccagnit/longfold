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

- **Context compaction** (`index.ts`) keeps user requests, constraints and selected evidence from messages and tool results. Large requests become labelled excerpts. Selection runs locally unless you explicitly enable [TypeSafe Jev](https://docs.typesafe.ai/introduction/quickstart), an optional service that receives up to one request per compaction.
- **Tool guards** (`loop-guard.ts`) stop a fourth identical call after three identical errors and provide `/loop-recover`. You can also filter stale `thinking` blocks for specific models.

**New in 0.4.2** — Jev is off by default, even if a key is already available. See [configuration](#configuration) and [upgrade instructions](#upgrading-an-existing-installation).

Ask for the original and current values together and [`longfold_recall`](#history-search) can show both ends of a long search on the first page. It skips the active question and keeps earlier questions searchable.

Checkpoints also track [updates to up to eight named tasks](#task-updates), including completed, blocked and reopened work. See the [40-compaction benchmark](bench/memory/README.md) and [changelog](CHANGELOG.md).

## Install

Requires Node ≥ 22.19. Version 0.4.2 was tested with Pi 1.12.0 on macOS.

```sh
pi install git:github.com/maccagnit/longfold
```

To use a local checkout in place, run `pi install ./longfold`. To try Longfold once without changing settings, run `pi -e git:github.com/maccagnit/longfold`.

Both extensions are enabled after install. Toggle each one with `pi config` (select it, then press Space), then run `/reload` in open sessions.

**Use only one compactor.** Disable other compaction extensions (for example `billion-context`'s `pi-native.js`) before enabling `index.ts`. The extension stands down if it sees the `compress`/`decompress`/`acp_status` tools, but it can't detect every other compactor.

### Upgrading an existing installation

Use one copy of Longfold. Disable the previous package before enabling the new one. An older Git tag keeps its original commands.

- Rename your extension settings file to `longfold.json` in the Pi agent directory. Replace the previous history tool name with `longfold_recall` in allowlists, prompts and any `staticReadTools`, `permanentErrors` or `parameterGuard` rules. The old settings file and command aliases are no longer used.
- You can leave your TypeSafe key in place. To keep using Jev after upgrading, add `"jevEnabled": true` to `longfold.json`. A key alone no longer enables the service.
- Run `/reload`, then `/longfold status`. Check the guard counts, `jevEnabled` and `selectorKey` before continuing.
- New checkpoints use `longfold/v1`. Existing sessions are never rewritten. An older checkpoint is treated as prior summary text, so its structured task state may need to be rebuilt. Use `longfold_recall` to search original messages or read a known entry ID, even if an old checkpoint suggests a different tool name.
- Search excludes earlier lookup calls and their results when a saved checkpoint identifies the former tool. You can still read these entries by ID. With no identifying checkpoint, a search can also return those copies.

For an existing Git clone, update its remote with `git remote set-url origin https://github.com/maccagnit/longfold.git`.

## Configuration

Everything is optional. With no configuration, the compactor runs in local mode and the loop guard filters no models.

### Optional TypeSafe Jev selection

To enable Jev, set `"jevEnabled": true` in `longfold.json`. Leave the flag out or set it to `false` for local selection. Run `/reload` after changing the flag. Both fast and summary modes respect it. The separate summary call still uses your active model in summary mode. `/longfold init` always runs locally.

When enabled, Jev can receive the shortened current request and up to eight candidate excerpts per compaction. Redaction is best effort. Longfold checks for a key in this order.

1. The `TYPESAFE_API_KEY` environment variable of the Pi process.
2. A key file: by default `~/.config/jev/typesafe.key`, or the path in `typesafeApiKeyFile` (config file below). The whole file is the key; surrounding whitespace is ignored.

A key file also works when Pi is started by a tool that doesn't inherit your shell environment. Keep the file private.

```sh
mkdir -p ~/.config/jev && (umask 077 && printf '%s' 'YOUR_KEY' > ~/.config/jev/typesafe.key)
```

`/longfold status` shows the current `jevEnabled` flag. When off, `selectorKey` is `disabled`. Longfold skips key lookup and sends no requests to Jev. When on, `selectorKey` shows `env`, `file`, `none`, `file_empty` or `file_unreadable`. Without a usable key, selection stays local.

`last.selector` describes the previous checkpoint and can differ from the current settings. Ordinary checkpoints record `disabled`, `missing_key`, `no_candidates`, `ok`, `timeout`, `unavailable` or `input_budget` in `details.metrics.selector`.

### Config file

Path: `<Pi agent dir>/longfold.json`, normally `~/.pi/agent/longfold.json`; `PI_CODING_AGENT_DIR` moves it. It's read when the extension loads, so run `/reload` after editing it.

```json
{
  "jevEnabled": false,
  "stripThinkingModels": ["my-llama-cpp/qwen*"]
}
```

| Key | Default | Meaning |
|---|---|---|
| `jevEnabled` | `false` | Set to `true` to allow hosted selection. Other types, including the string `"true"`, keep it off and report a configuration error. |
| `typesafeApiKeyFile` | `~/.config/jev/typesafe.key` | Key file used only when Jev is enabled and `TYPESAFE_API_KEY` is unset. `~` is expanded. |
| `stripThinkingModels` | `[]` | `provider/model-id` patterns (`*` wildcard). For these models, the loop guard drops earlier `thinking` blocks from the request projection. The saved session is unchanged. This helped a local Qwen escape a 112-call retry loop (see [docs/INCIDENT-2026-10-04.md](docs/INCIDENT-2026-10-04.md)). |

A malformed file never stops Pi from starting: defaults apply, and `/longfold status` reports `configError`.

### Optional tool guards

The usual guard still stops a fourth identical failed call. The three optional guards in `longfold.json` default to empty lists. The example below uses the guard options introduced in **0.3.4**. Replace the sample names with the exact names reported by Pi.

```json
{
  "guardModels": ["local/first", "remote/second"],
  "staticReadTools": ["read_snapshot", "mcp", "longfold_recall"],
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

When using **pi-mcp-adapter**, `mcp` serves many operations. Only successful `describe` and `instructions` requests count as static. Calls, searches and polling can repeat. For `longfold_recall`, only reading an entry by ID counts. Remove `mcp` from `staticReadTools` before downgrading to 0.3.3, which treats the whole gateway as a single tool.

The `mcpError` rule accepts `tool_not_found`, `server_not_found` or `server_disabled` from the adapter's structured result. It tracks the operation, requested name and server. A corrected name or different server gets a fresh attempt. Use `mcpTool` to check a single field inside the selected tool's `args` object or JSON string. Free-form content and nested tool calls are left alone.

The rules apply to the current user turn. Run `/reload` after editing the file. The `guards` section of `/longfold status` shows the model match and configured rule counts.

### Pi's own compaction settings

Ordinary compaction keeps Pi's trigger and boundary: it compacts when context exceeds `contextWindow − compaction.reserveTokens` (default 16,384), and keeps the last `compaction.keepRecentTokens` (default 20,000). For a 98,304-token window that means compacting at about 82k and resuming at about 25–35k (system prompt, tools, checkpoint and recent tail). For smaller windows, lower `keepRecentTokens` in `settings.json`, for example to 8000 for a 64k window.

## Commands and tool

```text
/longfold status       version, mode, Jev flag, key source, conflicts, last checkpoint metrics
/longfold fast         default: extractive checkpoint, no generative call
/longfold summary      add one bounded summary call to the active model (falls back to fast)
/longfold off          hand compaction back to Pi for this process (on re-enables)
/longfold init         one-off rescue of an already oversized session (see below)
/compact               Pi's normal command; uses the Longfold checkpoint while enabled
/loop-recover          continue from before a repeated-failure loop, in a preserved copy
```

### History search

The model gets one tool, `longfold_recall`. It takes `query` (case-insensitive search, 6 matches per page) or `id` (the raw entry, in 4,000-character pages). Pass `nextOffset` as `offset` to continue. It works on the current branch, also after reopening a session.

Search uses the active user request to choose an order. It excludes that request from topic results. You can read it by ID immediately or search for it after the turn ends. Earlier questions remain searchable even when the wording is identical.

- **Current state.** Recognized current-state questions start with the newest match. Historical, ambiguous and neutral questions start with the oldest.
- **Original and current values.** For a question like “What was the original service limit and what is it now?”, search for `service limit`. If more than six entries match, the first page also shows the last matching entry in `latestMatch`. In newest-first order it shows the first one in `earliestMatch`. This extra excerpt has a source ID and role. It can be a question or a superseded claim, so check the source before treating it as a decision.
- **Paging.** Set `order: "newest"` or `order: "oldest"` to override the default. Keep the same query and order across pages. The extra excerpt leaves `matches`, `total` and `nextOffset` unchanged. Its entry still appears on its regular page. If new matches arrive, restart at offset 0.

An exact phrase can also bring back user messages containing every query word on one line of up to 300 characters. For example, searching for “dispatch queue” can find “the queue for dispatch” even when an older message uses the exact phrase. Mixed results have `match: "mixed"` and label each hit `phrase` or `all_terms`. With no phrase hits, the broader all-terms search still covers other roles. Multi-word matching needs at least two distinct terms of two or more characters.

If mixed results span multiple pages, the first page includes `firstPhraseId` and `lastRelatedId`. These link to the earliest exact phrase and the latest additional user match. Neither identifies a verified decision. Check the message, its role and later changes.

## How a compaction works

1. Pi's `session_before_compact` hook supplies the messages to replace and the boundary. Pi chooses the boundary, so tool calls and their results stay together.
2. User requests are carried forward verbatim, newest last, while they total ≤ 6,000 estimated tokens. Above that limit, marked lines such as NOTE, CORRECTION, must and never get priority, newest first. Up to 600 tokens of the remaining space can go to short follow-ups on the same topics. Recent requests then get their first and last lines or their full text. Excerpts carry the source entry ID. Omitted requests remain available through `longfold_recall`. This step runs locally even when Jev is enabled.
3. Up to 8 candidate excerpts (complete lines, ≤ 800 characters each) are chosen locally from recent material, matches with the current request, task reports, errors and decisions.
4. When explicitly enabled with a key, Jev classifies each candidate as KEEP / SUMMARIZE / ARCHIVE / UNCERTAIN. ARCHIVE is applied only at probability ≥ 0.9. Only the shortened current request and the candidates are sent, after best-effort credential redaction (PEM keys, bearer/basic auth, `key/token/password/secret` assignments including JSON, `sk-`/`ts_`, AWS, GitHub, Slack, Google keys, JWTs, URL credentials). This is not a DLP guarantee.
5. The checkpoint targets 2,400 estimated tokens (UTF-8 bytes / 3, about 25% above real tokens for code). An extractive checkpoint can use up to 600 extra tokens for current task reports. A separate rule can preserve user requests or an earlier summary intact (about 7.7k at most in the stress test). The allowances do not stack. Every checkpoint must free ≥ 512 tokens and ≥ 30% of the span it replaces.
6. If no valid checkpoint can be built (for example too little to reclaim) or the extension fails, Pi's native compaction runs in the same request. Only a user abort cancels. Each fall-through is saved in the session as a `longfold-fallback` custom entry (not sent to the model) with the reason, because notices aren't visible in `pi -p`.

### How follow-ups are selected

When a user request of up to 150 estimated tokens risks being dropped, the compactor checks its lines against earlier marked lines. It looks for a pair of neighboring content words in either order and allows at most one content word from the marked line to be missing. It skips lines containing a question mark. Up to two follow-ups per pair can earn priority so a routine check need not displace a change. The original and the follow-ups stay in chronological order.

This is a wording heuristic. It can miss paraphrases or match a related instruction with a different meaning. It never declares an older instruction obsolete. A full budget of marked lines can still crowd out a change. Marking an important change explicitly helps.

### Task updates

A short user statement such as “The invoice export is pending”, “OPS-42: blocked” or “Reopen the invoice export” can introduce a task. The compactor tracks at most eight named topics in the current span and the preceding compatible checkpoint. It keeps the original wording, role and entry ID. An assistant's claim alone cannot advance a task.

A tool can update an existing topic when its report and success or failure flag agree. The compactor skips common read and search tools and its own recall results. For an MCP gateway it checks the paired call to identify the operation. Tool names and text are imperfect clues. A completed patch may cover only part of the task.

If a later short message mentions just one known topic but the transition is unclear, the checkpoint can show both the earlier report and the latest mention. Use the linked ID with `longfold_recall` to check the source. The labels describe the latest recognized match. They do not establish the current state of the project.

Direct matching checks one line of up to 240 characters. Longer user requests can qualify an existing report if their opening sentence names the task and includes a status or a reopening action. A question asking to reopen a task counts only as a related message. The entire request must fit within 600 estimated tokens to earn this priority. Tool reports must fit within 150. Long logs, pronouns and paraphrases can leave an update unrecognized.

User updates share the existing 600-token allowance with follow-ups to marked requests, which take priority. The eight candidates include three recent excerpts and, when task reports compete for space, a match for the active goal if available. For that slot, a tie between tool results favors the newer identifiable source. An older report loses priority after an explicit change unless it remains recent or relevant to the goal.

An extractive checkpoint can include up to four current reports beyond the eight candidates. These reports stay local. They do not enlarge the selector request or the summary prompt or restore an ARCHIVE choice.

The compactor first packs the evidence within the usual budget. It keeps everything that fits, then retries missing current reports before other selected quotes they displaced. Only current reports and their labels can count toward the shared 600-token margin above 2,400. The compactor uses only the space needed. It skips this margin when protected text already requires a larger budget. A report that leaves the checkpoint can break the link to a later tool update. Small compactions can omit the labels to fit.

### `/longfold init`

This is a one-off rescue for a session that is already too large. It makes two local passes (no API calls) and builds a fragment checkpoint aimed at 45% of the window. It then writes it into a **copy** of the session and switches to it; the original stays in `/resume`. It needs a saved session, an idle agent and a model with a known context window. It uses Pi's internal `prepareCompaction` (`dist/core/compaction/compaction.js`), which isn't part of the public API: a future Pi release may break `init` without affecting ordinary compaction.

## Known limits

- An extractive checkpoint loses active context. The originals can be recovered, but the model has to ask for them.
- Unmarked details in old user requests can leave the checkpoint once the 6,000-token pin cap is reached; they stay recoverable through `longfold_recall`.
- `summary` mode has never produced an accepted summary from a local Qwen within its 20 s limit. Keep `fast` unless your model is fast.
- Deleting the session file deletes the recoverable originals. `--no-session` sessions keep them only in memory.
- Windows was last tested with 0.3.4 and Pi 1.5.2. Linux remains unverified.

## Development

### Language support

Compaction uses all dictionaries in [languages/](languages/) together, so one conversation can mix languages. To add a language, create a JSON file, register it in [languages/index.ts](languages/index.ts) and add examples under [test/fixtures/](test/fixtures/). Keep code, comments and test descriptions in English.

- `pin` lists phrases that flag important user instructions. Matching uses the existing JavaScript word boundaries.
- `recallRecent` and `recallOriginal` mark explicit references to the two ends of a history. `recallStatus` and `recallHistory` guide ordering for broader requests. Only an explicit cue for each end triggers the extra excerpt. These rules read the active user request and leave the search text intact.
- `topicSkip` lists common lowercase words to ignore when matching follow-ups. Topic matching also skips words shorter than three characters and standalone ASCII numbers.
- The `task*` lists describe short reports, requests to reopen work, status words, exclusions and scope qualifiers. The subject matcher accepts up to four words and preserves scoped identifiers such as `sync-east`.
- `init`, `excerpt` and `candidate` provide substring hints for initial recovery, excerpt selection and ranking. Omit unused lists.

Entries are case-insensitive literal strings. Spaces inside a string are significant. The extension compiles these rules once when the module loads.

### Tests

```sh
npm test                                   # unit tests, no network
node --test bench/memory/memory.test.mjs   # offline benchmark checks
PI_PACKAGE_DIR="$(npm root -g)/@earendil-works/pi-coding-agent" npm run test:integration
TYPESAFE_API_KEY=... npm run test:live     # synthetic data only; sends to TypeSafe
```

`PI_PACKAGE_DIR` points at the installed Pi. The tests run against a temporary Pi agent dir, never your real config or key file. `bench/` holds the long-session benchmark ([bench/README.md](bench/README.md)). Measurement history: [docs/VALIDATION.md](docs/VALIDATION.md) and [docs/REVIEW-2026-10-29.md](docs/REVIEW-2026-10-29.md).

## License

MIT, see [LICENSE](LICENSE).
