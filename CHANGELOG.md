# Changelog

## 0.4.2 — 2027-01-02

### Optional Jev selection

- Longfold now selects excerpts locally by default in both fast and summary modes. Existing keys no longer enable TypeSafe Jev automatically. To use the hosted selector, set `"jevEnabled": true` in `longfold.json`, provide a key and run `/reload`.
- With Jev off, Longfold skips key lookup and sends no selector requests. A missing or invalid flag keeps Jev off. Other valid settings still apply if the flag has the wrong type.
- `/longfold status` shows `jevEnabled` and reports `selectorKey: "disabled"` when off. New checkpoints distinguish `disabled`, `missing_key` and `no_candidates`. Existing checkpoints and original messages stay unchanged.

## 0.4.1 — 2026-12-31

### History search

- Show both ends of a long search when the user asks for original and current values together. The first page adds one source excerpt in `latestMatch` or `earliestMatch` when the opposite end is off the page. The six regular results, total, cursor and full history are unchanged.
- Prioritize recent evidence for current-state requests in English and Italian. Historical or ambiguous time cues retain chronological order. Pass `order` to override the default and use the same order when paging.
- Exclude the active request from topic matches during a tool call. It remains readable by ID and searchable in later turns, including when another request repeats it verbatim.

### Breaking changes

- Use `/longfold`, `longfold.json` and `longfold_recall` for the local extension. Update tool allowlists, prompts and guard rules that reference the previous tool name. See the [upgrade instructions](README.md#upgrading-an-existing-installation).
- New checkpoints use `longfold/v1`, with `longfold-fallback` for native fallbacks and `longfold-init` for recovery. Existing session files are left untouched.
- Selector telemetry uses `selectorKey`, `selector`, `selectorRequests` and `selectorInputTokens`. Live scripts read `LONGFOLD_LIVE_MODEL`. The optional TypeSafe Jev service and its key location are unchanged.

## 0.3.5 — 2026-12-30

### Memory across compactions

- Keep short follow-ups to marked user instructions when older requests exceed the pin budget.
- Track recent reports for up to eight named tasks, including completed, blocked and reopened work. Preserve source IDs, roles and exact text. Link ambiguous later mentions to earlier evidence where possible.
- Allow up to 600 extra estimated tokens for task evidence in extractive mode. Use only the space needed, keep the minimum savings requirements and avoid stacking this allowance with larger protected checkpoints.
- Include reworded user messages alongside exact phrase results in history searches. Search remains chronological, with IDs for the earliest phrase and latest related user match on paginated mixed results.

### Development and verification

- Move English and Italian recognition rules into [language dictionaries](languages/).
- Add a [synthetic memory benchmark](bench/memory/README.md) for up to 40 consecutive compactions, including source checks, task transitions and archive recovery.
- Include the MCP scope helper in the temporary extension used by the hot-reload integration test.

Local compaction and history retrieval work without a hosted selector.
