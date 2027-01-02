import test from "node:test";
import assert from "node:assert/strict";
import { compact, makePlan, recall, tokens, LIMITS } from "../compact.ts";
import it from "./fixtures/it.json" with { type: "json" };

const user = content => ({ role: "user", content });
const tool = (content, isError = false, toolName = "verify") => ({ role: "toolResult", content, isError, toolName });
const claim = content => ({ role: "assistant", content });
const noise = Array.from({ length: 14 }, (_, i) => tool("Error: unrelated log " + i + " " + "x".repeat(220), true));
const pressure = Array.from({ length: 55 }, (_, i) => user("Inspect module " + i + " " + "x".repeat(350)));
function event(messages, previous) {
  const branchEntries = messages.map((message, i) => ({ type: "message", message, id: "s" + (previous?.id ?? "") + "-" + i }));
  if (previous) branchEntries.unshift(previous);
  return { branchEntries, preparation: { messagesToSummarize: messages, turnPrefixMessages: [],
    previousSummary: previous?.summary, firstKeptEntryId: "tail", tokensBefore: 86000 } };
}
async function cut(messages, previous, options) {
  const e = event([...messages, ...noise, tool("x".repeat(55000))], previous);
  const original = structuredClone(e);
  const { compaction: c } = await compact(e, options);
  assert.deepEqual(e, original);
  assert.ok(c);
  assert.ok(c.details.state.evidence.length <= 8);
  assert.ok(c.details.state.pins.filter(p => !p.omitted).reduce((sum, p) => sum + tokens(p.text), 0) <= LIMITS.pinTokens);
  assert.ok(tokens(c.summary) <= c.details.metrics.checkpointBudget);
  return { ...c, type: "compaction", id: (previous?.id ?? 0) + 1 };
}
const reports = ({ details: { state } }) => [...state.pins, ...state.evidence].filter(p => p.task);
function latest(c, expected) {
  const items = reports(c);
  assert.deepEqual(items.map(p => p.text), expected);
  for (const p of items) {
    assert.ok(c.summary.includes("[" + p.ref + "; " + (p.role ?? "user") + "; latest matching task update]\n" + p.text));
    assert.equal(c.summary.split(p.text).length, 2);
  }
}
function related(c, source, mention) {
  const prior = reports(c).find(p => p.text === source);
  const later = reports(c).find(p => p.text === mention);
  assert.ok(prior?.task.earlier);
  assert.equal(later?.task.previous, prior.ref);
  assert.equal(later.task.topic, prior.task.topic);
  assert.ok(c.summary.includes("earlier task evidence]\n" + source));
  assert.ok(c.summary.includes("later mention, verify status against " + prior.ref + "]\n" + mention));
}

test("A user task, failed tool, successful verification and reopening outlive competing messages", async () => {
  const lines = ["The billing queue is pending.", "Error: billing queue blocked by stale rows.",
    "The billing queue is complete. All checks passed.", "Reopen the billing queue for imports."];
  let prev;
  for (const [i, message] of [user(lines[0]), tool(lines[1], true), tool(lines[2]), user(lines[3])].entries()) {
    prev = await cut([message, claim("The billing queue is done."), ...pressure], prev);
    latest(prev, [lines[i]]);
    const ref = reports(prev)[0].ref;
    assert.equal(ref, "s" + (i * 2 || "") + "-0");
    prev = await cut(pressure, JSON.parse(JSON.stringify(prev)));
    latest(prev, [lines[i]]);
    assert.equal(reports(prev)[0].ref, ref);
  }
});

test("Italian transitions and a repeated request use the newest source even after a JSON reload", async () => {
  const t = it.task;
  let c = await cut([user(t.pending), tool(t.blocked, true)], undefined);
  latest(c, [t.blocked]);
  c = await cut([tool(t.done)], c);
  latest(c, [t.done]);
  related(await cut([user(t.request)], c), t.done, t.request);
  c = await cut([user(t.reopen), tool(t.blocked, true), user(t.reopen)], JSON.parse(JSON.stringify(c)));
  latest(c, [t.reopen]);
  assert.equal(reports(c)[0].ref, "s2-2");
});

test("A tool report never starts a task or advances a different scoped identifier", async () => {
  const pending = "Export-east is pending.", other = "Export-west is blocked.";
  const c = await cut([tool("Backup is complete."), user(pending), user(other), tool("Export is complete."),
    tool("Export-west-ui is complete."), tool("Export-east tests are complete."), tool("Export-east is not complete.")]);
  related(c, pending, "Export-east tests are complete.");
  assert.deepEqual(reports(c).filter(p => !p.task.earlier && !p.task.previous).map(p => p.text), [other]);
  const next = await cut([tool("Export-east is complete.")], c);
  latest(next, [other, "Export-east is complete."]);
});

test("Claims, readbacks, missing flags, contradictory outcomes, questions and quoted text earn no priority", async () => {
  const pending = "Task R-2 is pending.", done = "Task R-2 is complete.";
  const c = await cut([user(pending), claim(done), tool(done, true), tool(done, false, "read"), tool(done, false, "longfold_recall"),
    { role: "toolResult", content: done, toolName: "verify" }, { role: "custom", content: done },
    { role: "branchSummary", content: done }, user("If task R-2 is complete."),
    tool(done, false, "mcp"), tool(done, false, "read_file"), tool("Error: " + done),
    user("Task R-2 is complete?"), user('> ' + done),
    user("Check this example:\n" + done), tool("Task R-2 is blocked."), user(it.task.negative), user(it.task.question)]);
  latest(c, [pending]);
});

test("A user can contradict a completion without creating an affirmative claim", async () => {
  const c = await cut([user("Task R-2 is pending."), tool("Task R-2 is done."), user(it.task.done)]);
  const correction = "Task R-2 is not complete.";
  const next = await cut([user(correction), user(it.task.negative), ...pressure], c);
  related(next, "Task R-2 is done.", correction);
  related(next, it.task.done, it.task.negative);
  assert.equal(reports(next).length, 4);
});

test("A mention must match just one topic and never chains additional unconfirmed sources", async () => {
  const a = "Ledger import is pending.", b = "Ledger export is pending.";
  const c = await cut([user(a), user(b), user("Compare ledger import and ledger export again."),
    user("Review the ledger import logs."), tool("Ledger export: pending")]);
  related(c, a, "Review the ledger import logs.");
  assert.equal(reports(c).length, 3);
  const change = "Please restart the ledger import.";
  const next = await cut([user(change), ...pressure], c);
  related(next, a, change);
  assert.equal(reports(next).length, 3);
  const proof = "Checks passed for ledger import. Review completed.";
  const last = await cut([tool(proof)], JSON.parse(JSON.stringify(next)));
  related(last, a, proof);
  assert.equal(reports(last).length, 3);
  latest(await cut([tool("Ledger import is complete.")], last), [b, "Ledger import is complete."]);
});

test("A report with a narrower scope stays verbatim and an exact subject wins over a broader one", async () => {
  const a = "Uploader is pending.", b = "Uploader patch is pending.";
  const change = "The uploader patch is complete. Checks passed.";
  const broad = await cut([user(a), tool(change)]);
  latest(broad, [change]);
  assert.equal(reports(broad)[0].task.topic, "uploader");
  assert.ok(!broad.summary.includes("Uploader is complete."));
  const exact = await cut([user(a), user(b), tool(change)]);
  latest(exact, [a, change]);
  assert.equal(reports(exact)[1].task.topic, "uploader patch");
});

test("A newer report in a turn prefix supersedes the older one without changing the branch or recall", async () => {
  const a = user("Cache refresh is pending."), b = tool("Cache refresh is blocked.", true);
  const e = event([a, b, tool("x".repeat(40000))]);
  e.preparation.messagesToSummarize = [structuredClone(a)];
  e.preparation.turnPrefixMessages = [structuredClone(b), e.branchEntries[2].message];
  const c = (await compact(e)).compaction;
  latest(c, [b.content]);
  assert.equal(reports(c)[0].ref, "s-1");
  assert.equal(JSON.parse(recall(e.branchEntries, { id: "s-0" }).text).message.content, a.content);
  const projected = event([tool("x".repeat(30000))]);
  projected.preparation.messagesToSummarize.push(a);
  assert.equal(makePlan(projected).pins[0].task, undefined);
});

test("Only eight recent topics receive priority and explicit constraints still win when the pin cap fills", async () => {
  const tasks = Array.from({ length: 10 }, (_, i) => user("Worker-" + i + " is pending."));
  const c = await cut([...tasks, ...pressure]);
  latest(c, tasks.slice(-8).map(t => t.content));
  const next = await cut([tool("Worker-2 is blocked.", true), user("Worker-10 is pending.")], c);
  latest(next, [...tasks.slice(-6).map(t => t.content), "Worker-10 is pending.", "Worker-2 is blocked."]);
  const constraints = pressure.map(p => user("Constraint: " + p.content));
  const full = await cut([...tasks, ...constraints]);
  const control = await cut(constraints);
  assert.deepEqual(full.details.state.pins.filter(p => p.text.startsWith("Constraint:")).map(p => p.text),
    control.details.state.pins.filter(p => !p.omitted).map(p => p.text));
});

test("A foreign checkpoint cannot supply an anchor and a legacy checkpoint needs no migration", async () => {
  const previous = await cut([user("Billing is pending.")]);
  const toolUpdate = tool("Billing is complete.");
  const e = event([toolUpdate], previous);
  e.preparation.previousSummary = "Another projection";
  assert.ok(makePlan(e).candidates.every(c => !c.task));
  const old = structuredClone(previous);
  for (const p of old.details.state.pins) delete p.task;
  const c = await cut([toolUpdate], old);
  assert.equal(reports(c).length, 0);
  assert.ok(c.summary.includes("Billing is pending."));
});

function busySpan(padding = "") {
  const requests = Array.from({ length: 8 }, (_, i) => user("Worker-" + i + " is pending."));
  const results = requests.map((_, i) => tool("Worker-" + i + " is complete."));
  const goal = tool("deployment-code=Z12");
  const recent = ["One", "Two", "Three"].map(text => tool(text + padding));
  const e = event([...requests, goal, ...results, ...recent, tool("x".repeat(9000))]);
  return { e, goal, results, recent };
}

test("The active goal and three recent excerpts hold their places under tool pressure", () => {
  const { e, goal, results, recent } = busySpan();
  const { candidates } = makePlan(e, "deployment-code");
  assert.deepEqual(candidates.map(c => c.text), [goal, ...results.slice(-4), ...recent].map(m => m.content));
});

test("All eight reports fit alongside the goal and recent evidence and can advance after reload", async () => {
  const { e, goal, results, recent } = busySpan();
  const { compaction } = await compact(e, { activeGoal: "deployment-code" });
  latest(compaction, results.map(m => m.content));
  assert.deepEqual(compaction.details.state.evidence.map(c => c.text), [goal, ...results, ...recent].map(m => m.content));
  const previous = JSON.parse(JSON.stringify({ type: "compaction", id: 1, ...compaction }));
  const failed = tool("Worker-0 is blocked.", true);
  const next = event([failed, ...noise, tool("x".repeat(9000))], previous);
  const updated = (await compact(next, { activeGoal: "deployment-code" })).compaction;
  latest(updated, [...results.slice(1), failed].map(m => m.content));
  assert.equal(reports(updated).at(-1).ref, "s1-0");
  assert.ok(!updated.summary.includes(results[0].content));
});

test("A reworded request and a later tool report still point to the displaced completion by ID", async () => {
  const { e, results } = busySpan();
  const options = { activeGoal: "deployment-code" };
  const first = (await compact(e, options)).compaction;
  const original = e.branchEntries.find(entry => entry.message === results[0]);
  const request = user("Put Worker-0 back in the queue.");
  const failure = tool("Cannot proceed with Worker-0 until its index is rebuilt.", true);
  let previous = first;
  for (const [i, message] of [request, failure].entries()) {
    const prior = { type: "compaction", id: i + 1, ...previous };
    const next = event([message, ...noise, tool("x".repeat(9000))], prior);
    previous = (await compact(next, options)).compaction;
    const update = reports(previous).find(p => p.task.topic === "worker-0" && !p.task.earlier);
    assert.equal(update?.task.previous, original.id);
    assert.equal(update.text, message.content);
    assert.ok(previous.summary.includes("verify status against " + original.id + "]\n" + message.content));
    assert.deepEqual(JSON.parse(recall(e.branchEntries, { id: update.task.previous }).text), original);
  }
});

test("Only the missing reports use headroom after the selected UTF-8 evidence fits", async () => {
  const { e, goal, results, recent } = busySpan("界".repeat(680));
  const { compaction: c } = await compact(e, { activeGoal: "deployment-code" });
  const { metrics: m, state } = c.details;
  assert.deepEqual(state.evidence.map(p => p.text), [goal, ...results, ...recent].map(m => m.content));
  assert.equal(m.checkpointTarget, 2400);
  assert.ok(m.checkpointEstimate > 2400 && m.checkpointEstimate < 3000);
  assert.equal(m.checkpointEstimate, Math.ceil(Buffer.byteLength(c.summary) / 3));
  assert.equal(m.checkpointBudget, m.checkpointEstimate);
  assert.ok(m.adaptiveBudget);
  const previous = JSON.parse(JSON.stringify({ type: "compaction", id: 1, ...c }));
  const failure = tool("Worker-0 is blocked.", true);
  const next = event([failure, ...noise, tool("x".repeat(9000))], previous);
  const updated = (await compact(next, { activeGoal: "deployment-code" })).compaction;
  assert.equal(reports(updated).find(p => p.task.topic === "worker-0")?.ref, "s1-0");
  assert.ok(updated.summary.includes(failure.content));
  assert.ok(!updated.summary.includes(results[0].content));
});

test("Current reports and their labels can share the allowance with no loss of recent evidence", async () => {
  const report = tool("Worker-0 is complete.");
  const goal = tool("deployment-code=Z12");
  const recent = ["One", "Two", "Three"].map(text => tool(text + "a".repeat(75)));
  const e = event([user("Worker-0 is pending."), user("p".repeat(6510)), goal, report,
    user("Merge is pending."), ...recent, tool("x".repeat(31000))]);
  const { compaction: c } = await compact(e, { activeGoal: "deployment-code" });
  assert.deepEqual(c.details.state.evidence.map(p => p.text), [goal, report, ...recent].map(m => m.content));
  const ordinary = c.summary.replace(/\[s-3; toolResult; [^\n]+\]\n[^\n]+\n\n/, "").replace(/\[s-4; user; [^\n]+\]\n/, "");
  assert.ok(tokens(ordinary) <= 2400);
  assert.ok(tokens(c.summary) > 2400);
  assert.equal(c.details.metrics.checkpointBudget, tokens(c.summary));
  // The unlabelled user text and other quotes must still fit the original target.
  e.preparation.messagesToSummarize[1].content += "p".repeat(150);
  const tight = (await compact(e, { activeGoal: "deployment-code" })).compaction;
  assert.ok(tight.details.state.evidence.length < 5);
  assert.ok(tight.details.state.evidence.some(p => p.text === report.content));
});

test("The minimum reclaim takes precedence over task headroom", async () => {
  const { e } = busySpan("界".repeat(680));
  const activeGoal = "deployment-code";
  const { candidates, removed } = makePlan(e, activeGoal);
  // Size the filler so the 70% ceiling lands exactly on the ordinary target.
  const filler = e.preparation.messagesToSummarize.at(-1);
  const available = Math.ceil(LIMITS.checkpointTokens / 0.7) - (removed - tokens(filler.content));
  filler.content = "x".repeat(available * 3);
  const { compaction: c } = await compact(e, { activeGoal });
  const refs = c.details.state.evidence.map(p => p.ref);
  assert.ok(candidates.every(p => refs.includes(p.ref)));
  assert.ok(refs.length > 8 && refs.length < 12);
  assert.equal(c.details.metrics.checkpointEstimate, Math.ceil(Buffer.byteLength(c.summary) / 3));
  assert.ok(tokens(c.summary) <= LIMITS.checkpointTokens);
  assert.equal(c.details.metrics.checkpointBudget, LIMITS.checkpointTokens);
  assert.ok(c.details.metrics.savedEstimate >= LIMITS.minSavedTokens);
  filler.content += "x".repeat(42);
  const partial = (await compact(e, { activeGoal })).compaction;
  const { checkpointEstimate, removedEstimate, checkpointBudget } = partial.details.metrics;
  assert.ok(checkpointEstimate > 2400 && checkpointEstimate <= Math.floor(removedEstimate * 0.7));
  assert.equal(checkpointBudget, checkpointEstimate);
  assert.equal(partial.details.state.evidence.length, refs.length + 1);
});

test("Current reports share a single 600-token allowance and keep exact source IDs", async () => {
  const requests = Array.from({ length: 8 }, (_, i) => user("Worker-" + i + " is pending."));
  const results = requests.map((_, i) => tool("Worker-" + i + " is blocked due to " + "Å".repeat(185) + ".", true));
  const e = event([...requests, user("p".repeat(5800)), ...results, tool("deployment-code=Z12"), tool("x".repeat(35000))]);
  const { compaction: c } = await compact(e, { activeGoal: "deployment-code" });
  const { metrics: m } = c.details;
  const retained = reports(c);
  assert.ok(retained.length < results.length);
  assert.ok(m.checkpointEstimate > 2850 && m.checkpointEstimate <= 3000);
  assert.equal(m.checkpointBudget, m.checkpointEstimate);
  for (const p of retained) {
    assert.equal(JSON.parse(recall(e.branchEntries, { id: p.ref }).text).message.content, p.text);
    assert.equal(c.summary.split(p.text).length, 2);
  }
});

test("Historical reports and unrelated excerpts cannot open the task allowance", async () => {
  const requests = Array.from({ length: 8 }, (_, i) => user("Worker-" + i + " is pending."));
  const results = requests.map((_, i) => tool("Worker-" + i + " is complete."));
  const mentions = requests.map((_, i) => user("Review worker-" + i + " again."));
  const e = event([...requests, user("p".repeat(5900)), ...results, ...mentions, ...noise, tool("x".repeat(27000))]);
  const { compaction: c } = await compact(e);
  assert.equal(reports(c).filter(p => p.task.previous).length, 8);
  assert.ok(c.details.state.evidence.length < 8);
  assert.equal(c.details.metrics.checkpointBudget, LIMITS.checkpointTokens);
  assert.ok(!c.details.metrics.adaptiveBudget);
});

test("Task headroom never stacks on the allowance for an inherited checkpoint", async () => {
  const { e, results } = busySpan("界".repeat(730));
  e.preparation.previousSummary = "prior ".repeat(1300);
  const { compaction: c } = await compact(e, { activeGoal: "deployment-code" });
  const { checkpointBudget, checkpointEstimate } = c.details.metrics;
  const prefix = c.summary.split("Selected exact evidence:\n")[0] + "Selected exact evidence:\n\n\n";
  assert.ok(c.summary.includes(e.preparation.previousSummary));
  assert.ok(tokens(prefix) > LIMITS.checkpointTokens);
  assert.equal(checkpointBudget, tokens(prefix) + LIMITS.checkpointTokens);
  assert.ok(checkpointEstimate <= checkpointBudget);
  assert.ok(reports(c).length < results.length);
});

test("A tied goal slot favors the newer tool result without favoring a later assistant claim", () => {
  const { e } = busySpan();
  const update = tool("deployment-code=Z13");
  const later = claim("deployment-code=Z14");
  const messages = [...e.preparation.messagesToSummarize];
  messages.splice(9, 0, update, later);
  const projection = event(messages);
  projection.preparation.messagesToSummarize.splice(11, 0, tool("deployment-code=Z15"));
  const { candidates } = makePlan(projection, "deployment-code");
  assert.deepEqual(candidates.filter(c => c.text.startsWith("deployment-code")).map(c => c.text), [update.content]);
});

test("Local reports never expand the selector request or restore an archived candidate", async () => {
  const { e, results } = busySpan("界".repeat(690));
  const activeGoal = "deployment-code";
  const selected = makePlan(e, activeGoal).candidates.map(c => c.text);
  const archived = results.at(-1).content;
  assert.ok(selected.includes(archived));
  const fetchImpl = async (_, options) => {
    const { state } = JSON.parse(options.body);
    assert.deepEqual(state.candidates.map(c => c.text), selected);
    const answers = Object.fromEntries(selected.map((text, i) => {
      const choice = text === archived ? "ARCHIVE" : "KEEP";
      const probabilities = { KEEP: 0, SUMMARIZE: 0, ARCHIVE: 0, UNCERTAIN: 0, [choice]: 1 };
      return ["r" + i, { type: "choice", choice, probabilities, confidence: 1 }];
    }));
    return { ok: true, json: async () => ({ answers }) };
  };
  let prompt;
  const summarize = async source => {
    prompt = source;
    return { stopReason: "aborted" };
  };
  const { compaction } = await compact(e, { activeGoal, jevEnabled: true, key: "fake", fetchImpl, summarize });
  assert.equal(compaction.details.metrics.selector, "ok");
  assert.equal(compaction.details.metrics.selectorRequests, 1);
  assert.ok(compaction.details.metrics.checkpointEstimate > 2400);
  assert.ok(prompt.includes(results.at(-2).content));
  assert.ok(!prompt.includes(results[0].content) && !prompt.includes(archived));
  latest(compaction, results.slice(0, -1).map(m => m.content));
  assert.ok(!compaction.summary.includes(archived));
});

test("Task labels can be omitted before a small compaction gives up", async () => {
  const text = "Task item-0 is pending.";
  const { compaction } = await compact(event([user(text), tool("x".repeat(606 * 3))]));
  assert.ok(compaction);
  assert.ok(compaction.summary.includes(text));
  assert.ok(!compaction.summary.includes("latest matching task update"));
  assert.ok(compaction.details.metrics.savedEstimate >= LIMITS.minSavedTokens);
});

test("An optional selector can archive an update, while a fitting summary preserves the original report", async () => {
  const pending = user("Task R-2 is pending."), done = tool("Task R-2 is done.");
  for (const choice of ["SUMMARIZE", "ARCHIVE", "KEEP"]) {
    let calls = 0;
    const fetchImpl = async (_, options) => {
      calls++;
      const { state, questions } = JSON.parse(options.body);
      assert.ok(state.candidates.every(c => !c.task && !c.ref));
      assert.ok(state.candidates.length <= 8);
      const probabilities = { KEEP: 0, SUMMARIZE: 0, UNCERTAIN: 0, ARCHIVE: 0, [choice]: 1 };
      const answers = Object.fromEntries(Object.keys(questions).map(k => [k, { type: "choice", choice, probabilities, confidence: 1 }]));
      return { ok: true, json: async () => ({ answers }) };
    };
    const summarize = async prompt => {
      assert.equal(prompt.includes(done.content), choice !== "ARCHIVE");
      return { content: "Check the last report.", stopReason: "stop" };
    };
    const c = await cut([pending, done], undefined, { jevEnabled: true, key: "fake", fetchImpl, summarize });
    assert.equal(calls, 1);
    assert.equal(c.details.metrics.mode, "summary");
    latest(c, choice === "ARCHIVE" ? [] : [done.content]);
    if (choice === "ARCHIVE") {
      assert.ok(!c.summary.includes(done.content));
      latest(await cut(pressure, c), []);
    }
  }
});

test("Gateway results use their own operation and ignore readbacks, nested calls and mismatched metadata", async () => {
  const request = user("Catalog is pending.");
  const text = "Catalog is complete.";
  const call = (id, args) => ({ type: "toolCall", name: "mcp", id, arguments: args });
  const a = call("a", { server: "sample", tool: "catalog_verify" });
  const b = call("b", { server: "sample", tool: "catalog_read" });
  const output = (toolCallId, extra) => ({ ...tool(text, false, "mcp"), toolCallId, ...extra });
  const c = await cut([request, claim([a, b]), output("b"), output("a")]);
  // Both operations returned identical text under distinct source IDs.
  assert.deepEqual(reports(c).map(p => p.ref), ["s-3"]);
  assert.ok(c.summary.includes("[s-3; toolResult; latest matching task update]\n" + text));
  for (const messages of [
    [claim([a, b]), output("b")], [claim([a, a]), output("a")], [claim([b]), output("a")],
    [claim([a]), output("a", { parentToolCallId: "parent" })],
    [claim([a]), output("a", { details: { mode: "describe" } })],
    [claim([a]), output("a", { details: { mode: "call", requestedTool: "other" } })],
    [claim([a]), output("a", { details: { error: "tool_not_found" } })],
    [claim([a]), user("Continue."), output("a")],
    [claim([call("a", { describe: "catalog_verify", tool: "catalog_verify" })]), output("a")],
  ]) latest(await cut([request, ...messages]), [request.content]);
});

test("Conflicting sentences stay paired with the explicit report instead of asserting completion", async () => {
  const prior = "Task R-2 is pending.";
  for (const text of ["Task R-2 is complete. Actually it is still running.", "Task R-2 is complete. Rollback required."]) {
    const c = await cut([user(prior), tool(text), ...pressure]);
    related(c, prior, text);
    assert.ok(!c.summary.includes("latest matching task update"));
  }
});

test("A superseded tool failure yields to other evidence unless the goal calls for it", async () => {
  const failed = "Error: export blocked by incompatible columns.";
  const c = await cut([user("Export is pending."), tool(failed, true)]);
  const e = event([tool("Export is complete."), ...Array.from({ length: 10 }, (_, i) => tool("Log " + i))], c);
  const ordinary = makePlan(e, "Check the deployment").candidates;
  assert.ok(ordinary.some(p => p.text === "Export is complete." && p.task));
  assert.ok(!ordinary.some(p => p.text === failed));
  const focused = makePlan(e, "Investigate the incompatible columns").candidates;
  assert.ok(focused.some(p => p.text === failed && !p.task));
});

test("A named action in a question or longer request qualifies the report without silently closing it", async () => {
  const done = "Reconciliation is complete.";
  const c = await cut([user(done)]);
  for (const text of ["Could you reopen reconciliation?", "Reopen reconciliation.\nThe new export has duplicate rows.",
    "Reopen reconciliation for refunds. " + "Do a full dry run. ".repeat(45)]) {
    const next = await cut([user(text), ...pressure], c);
    related(next, done, text);
    related(await cut(pressure, JSON.parse(JSON.stringify(next))), done, text);
  }
  for (const text of ["Is reconciliation complete?", "Reopen it.", "Review the manual.\nReopen reconciliation."]) {
    latest(await cut([user(text)], c), [done]);
  }
});
