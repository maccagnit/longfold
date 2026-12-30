// Independent verification of the saved traces and matched-work cadence experiment.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { compactSpan, score } from "./measure.mjs";
import { estimate } from "./workload.mjs";
import { makePlan, messageText, recall } from "../../compact.ts";

const directory = process.argv[2];
const read = p => readFileSync(join(directory, p));
const digest = data => createHash("sha256").update(data).digest("hex");
const manifest = JSON.parse(read("manifest.json"));
for (const [file, hash] of Object.entries(manifest.files))
  assert.equal(digest(readFileSync(new URL(file, import.meta.url))), hash, "Source drift in " + file);

function verify(branch, report, trace) {
  const sources = new Map(), pending = new Set(), operations = new Set();
  const position = new Map(branch.map((e, i) => [e.id, i]));
  let parent = null, cut = 0, pairs = 0, timestamp = 0;
  for (const e of branch) {
    assert.equal(e.parentId, parent);
    assert.ok(!sources.has(e.id));
    parent = e.id;
    sources.set(e.id, e);
    if (e.type === "compaction") {
      const row = report.rows[cut];
      assert.equal(pending.size, 0);
      assert.equal(e.firstKeptEntryId, trace[cut].firstKept);
      assert.equal(sources.get(e.firstKeptEntryId).message.role, "user");
      assert.equal(e.tokensBefore, row.before);
      assert.equal(sources.size, row.entries);
      for (const f of row.scores) {
        const version = report.ledger.findLast(v => v.key === f.key && v.cut <= row.n);
        assert.equal(f.ref, version.ref);
        assert.equal(f.value, version.value);
        assert.equal(e.summary.includes(version.line), f.visible, "Summary mismatch for " + version.key);
        assert.equal(position.get(f.ref) >= position.get(e.firstKeptEntryId), f.tail);
      }
      cut++;
      continue;
    }
    const m = e.message;
    assert.ok(m.timestamp > timestamp);
    timestamp = m.timestamp;
    if (m.role === "assistant") for (const c of m.content) {
      if (c.type !== "toolCall") continue;
      assert.ok(!pending.has(c.id));
      pending.add(c.id);
      if (c.arguments.batch || c.arguments.args?.batch) operations.add(c.arguments.tool ?? c.name);
    }
    if (m.role === "toolResult") {
      assert.ok(pending.delete(m.toolCallId));
      pairs++;
    }
  }
  assert.equal(cut, manifest.cuts);
  assert.equal(pending.size, 0);
  assert.equal(report.rows.at(-1).verified, branch.length);
  return { pairs, operations: operations.size, originals: branch.length - cut };
}

// Group adjacent removed spans while keeping the final raw messages, goal and tail fixed.
// Larger groups are counterfactual and may exceed the simulated window.
async function replay(messages, trace, report, stride) {
  const branch = [];
  const position = new Map(messages.map((e, i) => [e.id, i]));
  let previous, start = 0, last = 0, scores;
  const focus = [];
  for (let i = stride - 1; i < trace.length; i += stride) {
    const { n, firstKept, last: final } = trace[i];
    const end = position.get(final) + 1, at = position.get(firstKept);
    const span = messages.slice(start, at), tail = messages.slice(at, end);
    branch.push(...messages.slice(last, end));
    const total = messages.slice(start, end).reduce((a, e) => a + estimate(messageText(e.message)), 0);
    const before = total + report.settings.overhead + estimate(previous?.summary ?? "");
    const { checkpoint, activeGoal, candidates } = await compactSpan(branch, span, tail, previous, before, stride === 1);
    if (stride === 1) {
      assert.equal(activeGoal, trace[i].activeGoal);
      assert.deepEqual(candidates, trace[i].candidates);
      assert.equal(span[0].id, trace[i].firstRemoved);
      const { scores: recorded, before: expected } = report.rows[i];
      assert.equal(before, expected);
      assert.deepEqual(score(report.ledger.filter(f => f.cut <= n), checkpoint, new Set(tail.map(e => e.id)), branch, false),
        recorded.map(({ lookup, ...s }) => s));
      // Isolate ranking from initial line extraction. Supply a topic, never an answer.
      if (n <= 2) {
        const event = { branchEntries: branch, preparation: { messagesToSummarize: span.map(e => e.message),
          turnPrefixMessages: [], previousSummary: previous?.summary } };
        for (const f of report.ledger.filter(f => f.group === "tool")) {
          const hit = c => c.ref === f.ref && c.text.includes(f.line);
          focus.push({ n, key: f.key, ordinary: candidates.some(hit), targeted: makePlan(event, f.query).candidates.some(hit) });
        }
      }
    }
    previous = { type: "compaction", id: "c" + n, ...checkpoint };
    branch.push(previous);
    start = at;
    last = end;
    if (i === trace.length - 1) scores = score(report.ledger, checkpoint, new Set(tail.map(e => e.id)), branch, false);
  }
  return { summary: previous.summary, scores, focus };
}

const jobs = [];
for (const { name, settings } of manifest.jobs) {
  const report = JSON.parse(read(name + ".json"));
  const raw = gunzipSync(read(name + ".jsonl.gz"));
  assert.equal(digest(raw), report.sha256);
  const branch = raw.toString().trimEnd().split("\n").map(line => JSON.parse(line));
  const trace = JSON.parse(gunzipSync(read(name + ".trace.gz")));
  assert.equal(report.rows.length, manifest.cuts);
  assert.equal(trace.length, manifest.cuts);
  const stats = verify(branch, report, trace);
  const result = { name, ...stats };
  if (settings.window === 98304) {
    const messages = branch.filter(e => e.type === "message");
    result.cadence = {};
    for (const stride of [1, 2, 4]) {
      const r = await replay(messages, trace, report, stride);
      if (stride === 1) {
        result.focus = r.focus;
        assert.equal(r.summary, branch.at(-1).summary);
        assert.deepEqual(r.scores, report.rows.at(-1).scores.map(({ lookup, ...s }) => s));
      }
      result.cadence[manifest.cuts / stride] = r.scores.filter(s => s.visible).map(s => s.key);
    }
    // A real user question is itself searchable. Probe immutable prefixes on both sides.
    const update = report.ledger.find(f => f.key === "staging" && f.cut === 5);
    const prefix = branch.slice(0, report.rows[9].entries);
    const queries = [update.query, update.query.split(" ").reverse().join(" "), "staging"];
    result.search = queries.map(query => {
      const question = { type: "message", id: "question", message: { role: "user", content: query + "?" } };
      const hits = b => recall(b, { query }).matches.some(m => m.id === update.ref);
      return { query, before: hits(prefix), after: hits([...prefix, question]) };
    });
  }
  jobs.push(result);
}
writeFileSync(join(directory, "audit.json"), JSON.stringify(jobs) + "\n");
console.log("Verified", jobs.length, "saved histories and", jobs.filter(j => j.cadence).length, "matched-work comparisons.");
