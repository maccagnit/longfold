# Memory retention across repeated compactions

This benchmark imports `compact()`, `makePlan()` and `recall()` directly. It supplies fictional development transcripts and synthetic boundaries. It needs Node 22.19 or later, with no package installation, Pi SDK, model server, provider credentials or personal data.

## Reproduce

From the repository root, choose a **new** result directory. The runner refuses to overwrite a run. Node's permission mode limits file access and blocks network access on the tested Node 26.8.2 host. For other Node releases check the permissions supported by that runtime. The harness uses only local imports and Node built-ins.

```sh
mkdir -p bench/results
out=bench/results/memory-035
node --permission --allow-fs-read=. bench/memory/memory.test.mjs
node --permission --allow-fs-read=. --allow-fs-write=bench/results bench/memory/run.mjs "$out"
node --permission --allow-fs-read=. --allow-fs-write=bench/results bench/memory/audit.mjs "$out"
node --permission --allow-fs-read=. --allow-fs-write=bench/results bench/memory/controls.mjs "$out"
node --permission --allow-fs-read=. --allow-fs-write=bench/results bench/memory/tasks.mjs "$out"
node --permission --allow-fs-read=. --allow-fs-write=bench/results bench/memory/report.mjs "$out"
```

All generated files live in the ignored results directory. Allow roughly 200 MB per run. Use the same source revision when auditing. The manifest pins the input files by hash. A missing checkpoint, changed entry, failed lookup by known ID, wrong reference, missing trace, rejected local compaction or selector request stops the run. There is no native summary stub.

## Workload and timing

- Six shapes use five seeds (7, 19, 42, 73, 101) and three language settings for 90 full histories. Four shapes follow the request, read and reply size ranges of `scripts/stress-compaction.mjs`. Two add direct tools and a single gateway with a vocabulary of 48 synthetic operations. These are prerecorded messages, with no MCP transport, schema loading or guard execution.
- The language setting varies user wording. Synthetic source, assistant responses, tool output and some prompts stay in English. Templates and topics repeat across runs. Interpret counts as scenario coverage rather than independent real-world samples.
- The main window, reserve, retained tail target and fixed overhead are 98,304 / 16,384 / 20,000 / 5,000. Smaller-window checks use one mixed-language seed per shape. Generated filler turns are capped to fit the reserve. Cut 0 holds the first 23 source facts before adding bulk work. Each cycle adds work until the simulated trigger is crossed, then keeps whole turns from the end. IDs are opaque and chronology follows the parent chain. Cycle 40 reloads the branch from a JSON round trip in memory.
- Window accounting uses the ceiling of visible JavaScript string length divided by four per message. The extension separately estimates checkpoint tokens from UTF-8 bytes divided by three. Neither is provider usage. The checkpoint's internal clock is frozen for reproducibility. External timers bracket only the actual call to `compact()`. Archive validation, candidate inspection, query timing, fixture generation and file I/O are separate. RSS and heap samples cover the entire benchmark process, including the evaluator.
- The audit repeats the main compactions and checks candidate selection, scores, boundaries and final summaries. It also merges two or four successive spans, yielding 20 or 10 compactions for the same final transcript, goal and retained tail. These artificial spans may exceed the simulated window. Use them only to isolate the effect of compaction frequency.

## Scoring

The side ledger stores source ID, exact text span, value, user-facing query, role and introduction cycle. It is never passed to the compactor. For each key, the latest declaration wins. The current source must be retained with its exact statement and be present in the rendered checkpoint. This criterion distinguishes a rollback from the first instance of the same value. An earlier **different** surviving value counts as conflicting. A statement that exists only in the tail has its own status. The scorer does not infer factual correctness or paraphrase equivalence.

The early matched cohort has six marked and six plain requests per history, split across short and longer messages. The five early neutral tool facts use short, head, middle, tail and single-line JSON placement. They have no explicit selection hints. An error and later verification reports are separate controls. The generated user workload contains few competing marked instructions. `controls.mjs` varies marker density and statement length to probe saturation.

Each milestone adds one new user statement and one verification result to the tail. Query probes cover all current facts outside that tail, using topic terms supplied by the fixture. The scorer follows pages until it finds the authoritative source or exhausts matches. An excerpt must include the statement to count as sufficient. These are informed queries before a user question is appended. The audit separately probes a stale exact match, reversed terms and a single topic before and after the same query appears in a user question. The master transcript never receives quiz answers.

## Concurrent task controls

`tasks.mjs` runs separately from the six main workloads. It writes `tasks.json` into an existing directory and refuses to replace it. The 36 synthetic histories cross one, four or eight concurrent tasks with English, Italian or alternating language and four styles. Direct statements and ticket labels introduce explicit topics. The prose control starts with a paraphrase. The switch control starts with direct statements and changes to free text after the first completion. The templates live in [task-phrases.json](task-phrases.json).

Each task has eight source events, including two reopenings and repeated wording at different IDs. Verification results and user requests supply the ground truth. Readbacks, assistant claims and questions are distractors. Fixed batches compete for space over 40 cuts. The branch is reloaded from JSON halfway through. The workload checks source references and recovers every declared task event by ID at the end.

`visible` and `oldConflict` use the same source and text tests as the main study. `marked` means the current source also has an explicit task label. `related` identifies a later mention linked to an earlier report for verification. `earlier` counts prior reports labeled as such. `staleTags` counts explicit labels on superseded sources. `falseTags` counts promoted updates outside the ledger. An older value can still appear in the text with or without a label. Report both kinds of result. Observations across adjacent checkpoints reuse the same facts.

## Output

| File | Contents |
|---|---|
| `manifest.json` | Input hashes, platform, job list, settings and seed |
| `<job>.jsonl.gz` | Synthetic messages and checkpoints with all original IDs and parent links |
| `<job>.trace.gz` | Per-cut source boundaries, active goal and ranked candidate set, as compressed JSON |
| `<job>.json` | Ledger, baseline, transcript hash, per-cut measurements and per-fact results |
| `audit.json` | Raw pair counts, same-work comparisons, goal sensitivity and query controls |
| `controls.json` | Marker pressure, paging, aliases, cloned references and branch-summary diagnostics |
| `tasks.json` | Per-source task coverage, earlier evidence, ambiguous mentions and incorrect priority across 1,440 cuts |
| `summary.csv` | All 40 main cuts. Query counts are zero and latency is empty on unprobed cuts |
| `sessions.csv` | Per-history metrics including smaller-window checks |
| `queries.csv` | Topic probes, source ranks, excerpt sufficiency and latencies |

The study measures direct retention and retrieval. Whether an agent recognizes missing evidence, resolves conflicting instructions or executes the right operation requires separate agent-level evaluation.
