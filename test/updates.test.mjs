import test from "node:test";
import assert from "node:assert/strict";
import { boundPins, compact, LIMITS, MARKER, recall, tokens } from "../compact.ts";
import it from "./fixtures/it.json" with { type: "json" };

const en = {
  initial: "Decision: the dispatch queue uses Atlas.",
  update: "Starting Monday, the queue for dispatch runs on Vega.",
  query: "dispatch queue",
};
const user = (id, content) => ({ type: "message", id, message: { role: "user", content } });
const pin = (ref, text) => ({ ref, text });
// Small requests fill the gaps left by the larger ones, so short lines cannot survive by luck.
const pressure = [
  ...Array.from({ length: 70 }, (_, i) => pin("ps" + i, "id-" + i)),
  ...Array.from({ length: 60 }, (_, i) => pin("p" + i, "Work item " + i + " " + "x".repeat(350))),
];

test("short follow-ups to a marked topic survive pressure without replacing the original", () => {
  for (const { initial, update, query } of [en, it.revision]) {
    const sources = [pin("old", initial), pin("new", update), pin("question", query + "?"), ...pressure];
    const original = structuredClone(sources);
    const kept = boundPins(sources);
    assert.deepEqual(kept.filter(p => !p.omitted).slice(0, 2), sources.slice(0, 2));
    assert.ok(!kept.some(p => p.ref === "question"));
    assert.ok(kept.filter(p => !p.omitted).reduce((n, p) => n + tokens(p.text), 0) <= LIMITS.pinTokens);
    assert.deepEqual(sources, original);
  }
});

test("one shared word, different identifiers and unrelated messages do not earn priority", () => {
  const kept = boundPins([pin("old", "Constraint: preserve dispatch-east queue."),
    pin("other", "The dispatch-west queue moves to Mercury."),
    pin("different", "Choose another queue."), pin("repeat", "Queue queue queue."), ...pressure]);
  assert.ok(kept.some(p => p.ref === "old"));
  assert.ok(!kept.some(p => ["other", "different", "repeat"].includes(p.ref)));
});

test("the same wording for two different modules with different settings is not a follow-up", () => {
  const kept = boundPins([pin("first", "Decision: send metrics for web-blue to endpoint-17."),
    pin("other", "Send metrics for web-green to endpoint-93."), ...pressure]);
  assert.ok(kept.some(p => p.ref === "first"));
  assert.ok(!kept.some(p => p.ref === "other"));
});

test("a later marked rollback ends priority for the intervening unmarked change", () => {
  const kept = boundPins([pin("old", en.initial), pin("revised", en.update),
    pin("rollback", "Correction: restore the dispatch queue to Atlas."), ...pressure]);
  assert.deepEqual(kept.filter(p => !p.omitted && !p.ref.startsWith("p")).map(p => p.ref), ["old", "rollback"]);
});

test("a value between topic words can move, and a later check does not immediately evict the change", () => {
  const kept = boundPins([pin("rule", "Decision: use port 8787 for metrics."),
    pin("change", "We finished the migration.\nThe metrics port is now 9009."),
    pin("check", "Review the metrics port."), ...pressure]);
  assert.ok(kept.some(p => p.ref === "change" && p.text.includes("9009")));
});

test("other roles cannot claim follow-up priority or displace the user change", () => {
  const other = ["custom", "branchSummary"].map(role => ({ role, ref: role, text: en.query + " " + role }));
  const kept = boundPins([pin("old", en.initial), pin("update", en.update), ...other, ...pressure]);
  assert.ok(kept.some(p => p.ref === "update"));
  assert.ok(!kept.some(p => p.role));
});

test("follow-ups share the existing cap and never evict a protected line", () => {
  const marked = Array.from({ length: 40 }, (_, i) =>
    pin("rule" + i, ("Decision: keep service-" + i + " traffic on Aurora.").padEnd(450)));
  const updates = marked.map((_, i) => pin("new" + i, "Move service-" + i + " traffic to Nimbus."));
  const full = boundPins([...marked, ...updates]);
  assert.deepEqual(full.filter(p => !p.omitted), marked);
  assert.match(full[0].text, /longfold_recall/);
  // With competing updates, reserve at most one normal request's allowance.
  const kept = boundPins([...marked.slice(0, 20), ...updates.map(p => pin(p.ref, p.text.padEnd(450))), ...pressure]);
  assert.equal(kept.filter(p => p.ref?.startsWith("rule")).length, 20);
  assert.deepEqual(kept.filter(p => p.ref?.startsWith("new")).map(p => p.ref), ["new16", "new17", "new18", "new19"]);
});

test("a checkpoint from an older session carries a later user change across repeated bounds", async () => {
  const first = user("old", en.initial), update = user("change", en.update);
  let prior = { type: "compaction", summary: "Previous session", details: { engine: MARKER,
    state: { pins: [pin(first.id, en.initial)], evidence: [], brief: "" } } };
  const branch = [first, prior];
  for (let n = 0; n < 3; n++) {
    const fresh = pressure.map(p => user(n + "-" + p.ref, n + " " + p.text));
    if (!n) fresh.unshift(update);
    fresh.push({ type: "message", id: "log" + n, message: { role: "toolResult", content: "routine\n".repeat(6000) } });
    branch.push(...fresh);
    const { compaction } = await compact({ branchEntries: branch, preparation: {
      messagesToSummarize: fresh.map(e => e.message), turnPrefixMessages: [],
      previousSummary: prior.summary, firstKeptEntryId: "tail", tokensBefore: 48000,
    } });
    assert.equal(compaction.details.metrics.selectorRequests, 0);
    assert.deepEqual(compaction.details.state.pins.filter(p => p.ref === update.id).map(p => p.text), [en.update]);
    assert.ok(compaction.summary.includes(en.initial));
    assert.ok(compaction.summary.indexOf(en.initial) < compaction.summary.indexOf(en.update));
    prior = structuredClone({ type: "compaction", id: "cut" + n, ...compaction });
    branch.push(prior);
  }
  assert.deepEqual(JSON.parse(recall(branch, { id: first.id }).text), first);
});

test("a phrase hit and the question itself cannot hide a reworded user change", () => {
  for (const { initial, update, query } of [en, it.revision]) {
    const branch = [user("initial", initial), user("update", update), user("question", query + "?")];
    for (const terms of [query, query.split(" ").reverse().join(" ")]) {
      const asked = [...branch, user("asked", terms + "?")];
      const result = recall(asked, { query: terms });
      assert.deepEqual(result.matches.map(m => m.id), asked.map(e => e.id));
      assert.equal(result.match, "mixed");
      assert.equal(result.matches[1].excerpt, update);
      assert.equal(result.matches[1].match, "all_terms");
      assert.equal(result.matches.at(-1).match, "phrase");
    }
  }
});

test("mixed recall pages stay ordered, bounded and free of duplicate hits and tool echoes", () => {
  const branch = Array.from({ length: 15 }, (_, i) => user("id" + i, i % 2 ? en.initial : en.update));
  branch.splice(4, 0, { type: "message", id: "recall", message: { role: "toolResult", toolName: "longfold_recall", content: en.query } });
  const ids = [];
  for (const [offset, nextOffset] of [[0, 6], [6, 12], [12, null], [22, null]]) {
    const result = recall(branch, { query: en.query, offset });
    assert.equal(result.nextOffset, nextOffset);
    assert.equal(result.total, 15);
    assert.ok(result.matches.length <= 6);
    ids.push(...result.matches.map(m => m.id));
  }
  assert.deepEqual(ids, branch.filter(e => e.id !== "recall").map(e => e.id));
});

test("crowded first pages link directly to the first phrase and last related user message", () => {
  for (const [many, last] of [[en.initial, en.update], [en.update, en.initial]]) {
    const branch = Array.from({ length: 10 }, (_, i) => user("id" + i, i === 9 ? last : many));
    const first = recall(branch, { query: en.query });
    assert.equal(first.matches.length, 6);
    assert.equal(first.firstPhraseId, last === en.initial ? "id9" : "id0");
    assert.equal(first.lastRelatedId, last === en.initial ? "id8" : "id9");
    for (const id of [first.firstPhraseId, first.lastRelatedId])
      assert.deepEqual(JSON.parse(recall(branch, { id }).text), branch.find(e => e.id === id));
    const next = recall(branch, { query: en.query, offset: first.nextOffset });
    assert.deepEqual([...first.matches, ...next.matches].map(m => m.id), branch.map(e => e.id));
  }
});

test("mixed recall does not expand exact hits with substrings, distant terms or partial identifiers", () => {
  const branch = [user("source", "cache route A"), user("wrong", "route for cache B"),
    user("substring", "caches on route A"), user("distant", "cache\n" + "x".repeat(1000) + "\nroute A")];
  const result = recall(branch, { query: "cache route A" });
  assert.deepEqual(result.matches.map(m => m.id), ["source"]);
  assert.equal(result.match, "phrase");
});

test("the excerpt covers the matching line in long user text and excludes loose non-user hits", () => {
  const update = user("new", "İ".repeat(900) + "\n" + en.update + "\n" + "z".repeat(1000));
  const history = [user("initial", en.initial), { type: "message", id: "log",
    message: { role: "toolResult", content: en.update } }, update];
  const result = recall(history, { query: en.query });
  assert.deepEqual(result.matches.map(m => m.id), ["initial", "new"]);
  assert.ok(result.matches[1].excerpt.includes(en.update));
  assert.ok(result.matches[1].excerpt.length <= 380);
});
