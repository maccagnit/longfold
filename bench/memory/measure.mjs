import assert from "node:assert/strict";
import { compact, makePlan, messageText, recall, tokens } from "../../compact.ts";

export function byId(branch, id, original) {
  let text = "", offset = 0, pages = 0;
  do {
    const part = recall(branch, { id, offset });
    text += part.text;
    offset = part.nextOffset;
    pages++;
    assert.equal(part.totalChars, original.length);
    if (offset !== null) assert.equal(offset, text.length);
  } while (offset !== null);
  assert.ok(text === original, "Changed archive entry " + id);
  return pages;
}

// A hit with the right ID can still show a fragment that omits the answer.
export function search(branch, fact) {
  const started = performance.now();
  let offset = 0, rank = null, sufficient = false, firstMs, mode, total;
  do {
    const result = recall(branch, { query: fact.query, offset });
    firstMs ??= performance.now() - started;
    mode = result.match;
    total = result.total;
    const i = result.matches.findIndex(m => m.id === fact.ref);
    if (i !== -1) {
      rank = offset + i + 1;
      sufficient = result.matches[i].excerpt.includes(fact.line);
      break;
    }
    offset = result.nextOffset;
  } while (offset !== null);
  return { mode, total, rank, sufficient, firstMs, searchMs: performance.now() - started };
}

export function score(ledger, checkpoint, recent, branch, probe) {
  const { pins, evidence } = checkpoint.details.state;
  const kept = [...pins, ...evidence];
  const facts = new Map();
  const surviving = new Map();
  for (const f of ledger) {
    const visible = kept.some(k => k.ref === f.ref && k.text.includes(f.line)) && checkpoint.summary.includes(f.line);
    const tail = recent.has(f.ref);
    const olderValues = surviving.get(f.key) ?? [];
    facts.set(f.key, {
      key: f.key, group: f.group, ref: f.ref, introduced: f.cut, visible, tail,
      previous: facts.has(f.key), old: olderValues.length > 0,
      oldConflict: olderValues.some(v => v !== f.value), value: f.value,
    });
    if (visible) surviving.set(f.key, [...olderValues, f.value]);
  }
  const scores = [...facts.values()];
  if (probe) {
    const sources = new Map(ledger.map(f => [f.ref, f]));
    for (const s of scores) {
      // Only a retrieval target after leaving the retained tail.
      if (!s.tail) s.lookup = search(branch, sources.get(s.ref));
    }
  }
  return scores;
}

export function checkReferences(state, sources) {
  const ids = new Set();
  for (const item of [...state.pins, ...state.evidence]) {
    if (item.omitted) continue;
    assert.ok(sources.has(item.ref), "Unresolvable source " + item.ref);
    const text = messageText(sources.get(item.ref).message);
    const excerpts = item.excerpt ? item.text.split("\n").slice(1) : [item.text];
    assert.ok(excerpts.every(line => text.includes(line)), "Incorrect source " + item.ref);
    ids.add(item.ref);
  }
  return ids;
}

export function duplicates(state) {
  const seen = new Set();
  let repeated = 0, total = 0;
  for (const item of [...state.pins, ...state.evidence]) {
    if (item.omitted) continue;
    const text = item.excerpt ? item.text.split("\n").slice(1).join("\n") : item.text;
    if (!text) continue;
    const size = tokens(text);
    if (seen.has(text)) repeated += size;
    seen.add(text);
    total += size;
  }
  return { repeated, total };
}

export async function compactSpan(branch, span, tail, previous, before, inspect) {
  const fileOps = { read: new Set(), written: new Set(), edited: new Set() };
  for (const { message } of span) {
    if (message.role !== "assistant") continue;
    for (const c of message.content) {
      if (c.type === "toolCall" && c.name === "read") fileOps.read.add(c.arguments.path);
      if (c.type === "toolCall" && c.name === "edit") fileOps.edited.add(c.arguments.path);
    }
  }
  const activeGoal = messageText(tail.findLast(e => e.message.role === "user").message);
  const event = { branchEntries: branch, preparation: {
    messagesToSummarize: span.map(e => e.message), turnPrefixMessages: [],
    firstKeptEntryId: tail[0].id, previousSummary: previous?.summary, tokensBefore: before, fileOps,
  } };
  const cpu = process.cpuUsage(), start = performance.now();
  // Use a logical clock inside the checkpoint so saved artifacts are reproducible.
  const result = await compact(event, { activeGoal, now: () => 0, fetchImpl: () => assert.fail("Unexpected external request") });
  const ms = performance.now() - start;
  const cost = process.cpuUsage(cpu);
  assert.ok(result.compaction, "No local checkpoint: " + result.reason);
  const { details, firstKeptEntryId } = result.compaction;
  assert.equal(firstKeptEntryId, tail[0].id);
  assert.equal(details.metrics.mode, "extractive");
  assert.equal(details.metrics.selectorRequests, 0);
  assert.equal(details.metrics.summary, "disabled");
  // Diagnostics are deliberately outside the timing interval.
  const candidates = inspect ? makePlan(event, activeGoal).candidates : undefined;
  return { checkpoint: result.compaction, ms, cpuMs: (cost.user + cost.system) / 1000, candidates, activeGoal };
}
