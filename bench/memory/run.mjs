import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { messageText } from "../../compact.ts";
import { workload, shapes, seeds, languages, estimate, milestones } from "./workload.mjs";
import { byId, checkReferences, compactSpan, duplicates, score } from "./measure.mjs";

const hash = text => createHash("sha256").update(text).digest("hex");
const turnSize = entries => entries.reduce((sum, e) => sum + estimate(messageText(e.message)), 0);
const write = (dir, name, data) => writeFileSync(join(dir, name), JSON.stringify(data) + "\n");
export const windows = [
  { window: 98304, reserve: 16384, keep: 20000, overhead: 5000 },
  { window: 65536, reserve: 16384, keep: 8000, overhead: 5000 },
  { window: 32768, reserve: 4096, keep: 4000, overhead: 5000 },
];

export async function run(config, settings, cuts = 40) {
  const { window, reserve, keep, overhead } = settings;
  const { ledger, story, work, tail } = workload(config);
  const rows = [], trace = [], originals = new Map(), sources = new Map();
  let branch = [], pending = [], previous, size = 0, bytes = 0, baseline;
  function append(entry) {
    entry.parentId = branch.at(-1)?.id ?? null;
    if (entry.type === "message") entry.message.timestamp = 1700000000000 + branch.length;
    const raw = JSON.stringify(entry);
    assert.ok(!originals.has(entry.id));
    originals.set(entry.id, raw);
    bytes += Buffer.byteLength(raw) + 1;
    branch.push(entry);
    if (entry.type === "message") sources.set(entry.id, entry);
  }
  function add(turn) {
    for (const e of turn) append(e);
    const count = turnSize(turn);
    pending.push({ turn, count });
    size += count;
  }
  for (let n = 1; n <= cuts; n++) {
    // A JSON round trip exercises loss of object identity without using a session SDK.
    if (n === 40) {
      branch = JSON.parse(JSON.stringify(branch));
      const restored = new Map(branch.map(e => [e.id, e]));
      previous = restored.get(previous.id);
      for (const p of pending) p.turn = p.turn.map(e => restored.get(e.id));
    }
    const start = branch.length;
    for (const t of story(n)) add(t);
    if (n === 1) baseline = { facts: ledger.length, visibleTokens: size, entries: branch.length };
    const priorSize = estimate(previous?.summary ?? "");
    // Milestones include a new fact in the tail as a positive control.
    const extra = milestones.includes(n) ? tail(n) : null;
    const limit = window - reserve - overhead - priorSize - (extra ? turnSize(extra) : 0);
    while (size <= limit) add(work(reserve));
    if (extra) add(extra);
    const before = size + priorSize + overhead;
    assert.ok(before > window - reserve && before <= window, "Trigger outside synthetic window");
    let recent = 0, at = pending.length;
    while (at > 0 && (at === pending.length || recent + pending[at - 1].count <= keep)) recent += pending[--at].count;
    const span = pending.slice(0, at).flatMap(p => p.turn);
    pending = pending.slice(at);
    const kept = pending.flatMap(p => p.turn);
    assert.ok(span.length && kept.length);
    assert.equal(span[0].message.role, "user");
    const { checkpoint, ms, cpuMs, candidates, activeGoal } = await compactSpan(branch, span, kept, previous, before, true);
    const { details, summary } = checkpoint;
    previous = { type: "compaction", id: "c" + n, ...checkpoint };
    append(previous);
    const mem = process.memoryUsage();
    const references = checkReferences(details.state, sources);
    const ids = new Set(references);
    for (let i = n === cuts ? 0 : start; i < branch.length; i++) ids.add(branch[i].id);
    ids.add(branch[(n * 97) % branch.length].id);
    let pages = 0;
    for (const id of ids) pages += byId(branch, id, originals.get(id));
    assert.throws(() => byId(branch, "sibling", ""), /not on current branch/);
    const probe = milestones.includes(n);
    const scores = score(ledger, checkpoint, new Set(kept.map(e => e.id)), branch, probe);
    const after = overhead + estimate(summary) + recent;
    rows.push({ n, before, after, room: window - reserve - after, recent, removed: size - recent,
      pins: details.state.pins.filter(p => !p.omitted).length, pinMode: details.metrics.pins,
      checkpointTokens: details.metrics.checkpointEstimate, summaryBytes: Buffer.byteLength(summary),
      stateBytes: Buffer.byteLength(JSON.stringify(details.state)),
      filesBytes: Buffer.byteLength(JSON.stringify([details.readFiles, details.modifiedFiles])),
      branchBytes: bytes, entries: branch.length, references: references.size, verified: ids.size, pages,
      duplicates: duplicates(details.state), ms, cpuMs, rss: mem.rss, heap: mem.heapUsed, scores });
    trace.push({ n, firstRemoved: span[0].id, firstKept: kept[0].id, last: kept.at(-1).id, activeGoal, candidates });
    size = recent;
  }
  // Check acquisition and chronology independently of checkpoint contents.
  for (const f of ledger) {
    const source = messageText(sources.get(f.ref).message);
    const at = source.indexOf(f.line);
    assert.ok(at >= 0 && (f.group === "task" || f.line.includes(f.value)), "Missing fact " + f.key);
    assert.ok(!f.query.toLowerCase().includes(f.value.toLowerCase()));
    f.span = [at, at + f.line.length];
  }
  assert.deepEqual(branch.map(e => e.id), [...originals.keys()]);
  const raw = [...originals.values()].join("\n") + "\n";
  return { report: { config, settings, baseline, rows, sha256: hash(raw), ledger }, trace, raw };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  assert.ok(dir, "Provide a new output directory");
  const source = ["../../compact.ts", "../../selector.ts", "../../mcp-scope.ts", "../../languages/index.ts", "../../languages/en.json",
    "../../languages/it.json", "run.mjs", "workload.mjs", "measure.mjs", "en.json", "it.json"];
  const files = Object.fromEntries(source.map(p => [p, hash(readFileSync(new URL(p, import.meta.url)))]));
  const jobs = [];
  for (const settings of windows) for (const shape of shapes) {
    for (const language of languages) for (const seed of seeds) {
      if (settings !== windows[0] && (language !== "mixed" || seed !== 42)) continue;
      jobs.push({ name: [settings.window, shape, language, seed].join("-"), settings, config: { seed, language, shape } });
    }
  }
  mkdirSync(dir);
  write(dir, "manifest.json", { node: process.version, platform: process.platform, arch: process.arch, files, jobs, cuts: 40 });
  const start = performance.now();
  for (const { name, config, settings } of jobs) {
    const { report, trace, raw } = await run(config, settings);
    writeFileSync(join(dir, name + ".jsonl.gz"), gzipSync(raw, { level: 1 }));
    writeFileSync(join(dir, name + ".trace.gz"), gzipSync(JSON.stringify(trace)));
    write(dir, name + ".json", report);
    console.log(name, report.rows.length, "cuts", Math.round((performance.now() - start) / 1000), "s elapsed");
  }
}
