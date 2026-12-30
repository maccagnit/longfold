# Changelog

## 0.3.5 — 2026-12-30

### Memory across compactions

- Keep short follow-ups to marked user instructions when older requests exceed the pin budget.
- Track recent reports for up to eight named tasks, including completed, blocked and reopened work. Preserve source IDs, roles and exact text. Link ambiguous later mentions to earlier evidence where possible.
- Allow up to 600 extra estimated tokens for task evidence in extractive mode. Use only the space needed, keep the minimum savings requirements and avoid stacking this allowance with larger protected checkpoints.
- Include reworded user messages alongside exact phrase results in `jev_recall`. Search remains chronological, with IDs for the earliest phrase and latest related user match on paginated mixed results.

### Development and verification

- Move English and Italian recognition rules into [language dictionaries](languages/).
- Add a [synthetic memory benchmark](bench/memory/README.md) for up to 40 consecutive compactions, including source checks, task transitions and archive recovery.
- Include the MCP scope helper in the temporary extension used by the hot-reload integration test.

Existing sessions and configuration remain compatible. Local compaction and history retrieval require no Jev key.
