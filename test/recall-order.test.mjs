import assert from "node:assert/strict";
import test from "node:test";
import { recall } from "../compact.ts";
import it from "./fixtures/it.json" with { type: "json" };

const user = (id, content) => ({ type: "message", id, message: { role: "user", content } });
const rows = Array.from({ length: 14 }, (_, i) => user("u" + i, "Release gate revision " + i));
const ids = result => result.matches.map(hit => hit.id);

test("the latest user request selects recent status evidence across languages and tool calls", () => {
  for (const prompt of ["What is the current state?", "Show the LATEST decision.", "What is live now?",
    it.recall.current, it.recall.latest, it.recall.other]) {
    const history = [...rows, user("request", [{ type: "text", text: prompt }]),
      { type: "message", id: "call", message: { role: "assistant", content: [
        { type: "toolCall", name: "longfold_recall", arguments: { query: "release gate" } }] } },
      { type: "message", id: "echo", message: { role: "toolResult", toolName: "longfold_recall", content: "release gate history" } }];
    const result = recall(history, { query: "release gate" });
    assert.equal(result.order, "newest");
    assert.deepEqual(ids(result), ["u13", "u12", "u11", "u10", "u9", "u8"]);
    assert.equal(result.total, rows.length);
    assert.equal(result.nextOffset, 6);
    assert.deepEqual(ids(recall(history, { query: "release gate", order: "oldest" })), ids(recall(rows, { query: "release gate" })));
  }
});

test("completed turns do not set the order of later standalone searches", () => {
  const history = [...rows, user("request", "Which plan is current?"),
    { type: "message", id: "reply", message: { role: "assistant", content: [{ type: "text", text: "Done." }] } },
    { type: "compaction", id: "cut", summary: "Current settings" }];
  const query = "release gate";
  assert.deepEqual(recall(history, { query }), recall(rows, { query }));
  assert.equal(ids(recall(history, { query, order: "newest" }))[0], "u13");
});

test("neutral or historical requests keep chronological order and do not inherit an older request", () => {
  for (const prompt of ["Compare the original and current plans.", "What was the previous status of this task?",
    "Review the concurrent jobs in latest_cache and current-build.", it.recall.neutral, it.recall.history]) {
    const history = [...rows, user("older", "Which plan is current?"), user("request", prompt)];
    assert.equal(ids(recall(history, { query: "release gate" }))[0], "u0");
    assert.equal(ids(recall(history, { query: "release gate", order: "newest" }))[0], "u13");
  }
  assert.throws(() => recall(rows, { query: "release gate", order: "sideways" }), /order/i);
});

test("both directions paginate the same phrase, all-term and mixed matches without mutating the branch", () => {
  for (const kind of ["phrase", "all_terms", "mixed"]) {
    const history = rows.map((row, i) => kind === "phrase" || (kind === "mixed" && i % 2)
      ? row : user(row.id, "The gate for release is green."));
    const original = structuredClone(history);
    for (const order of ["oldest", "newest"]) {
      const seen = [];
      let offset = 0;
      do {
        const page = recall(history, { query: "release gate", order, offset });
        assert.equal(page.match, kind);
        assert.equal(page.total, rows.length);
        assert.ok(page.matches.length <= 6);
        if (kind === "mixed" && offset === 0) {
          assert.equal(page.firstPhraseId, "u1");
          assert.equal(page.lastRelatedId, "u12");
        }
        seen.push(...ids(page));
        offset = page.nextOffset;
      } while (offset !== null);
      assert.deepEqual(seen, (order === "newest" ? history.toReversed() : history).map(e => e.id));
      assert.deepEqual(ids(recall(history, { query: "release gate", order, offset: 99 })), []);
    }
    assert.deepEqual(history, original);
  }
});

test("newest uses branch position, preserves matching questions and leaves exact ID paging alone", () => {
  const history = [user("z", "Ticket R07 is pending."), user("a", "Reopen ticket R07. " + "x".repeat(5000)),
    user("q", "What is the current status of ticket R07?")];
  history[0].timestamp = "2030-01-01";
  history[1].timestamp = "2020-01-01";
  assert.deepEqual(ids(recall(history, { query: "R07" })), ["q", "a", "z"]);
  const a = recall(history, { id: "a", order: "newest" });
  const b = recall(history, { id: "a", offset: a.nextOffset, order: "oldest" });
  assert.deepEqual(JSON.parse(a.text + b.text), history[1]);
  assert.equal(b.nextOffset, null);
});

const search = (branch, params) => recall(branch, params, { excludeActiveRequest: true });

test("only the active request is skipped, including across tool calls and compaction", () => {
  const prompt = "What is the current status of ticket R07?";
  const request = user("active", [{ type: "text", text: prompt }]);
  const branch = [user("previous", prompt), user("fact", "Ticket R07 is blocked."), request,
    { type: "message", id: "call", message: { role: "assistant", content: [
      { type: "toolCall", name: "inspect", arguments: {} }] } },
    { type: "message", id: "tool", message: { role: "toolResult", toolName: "inspect", content: "Ticket R07 passed." } },
    { type: "compaction", id: "cut", summary: "Ticket R07" }];
  const original = structuredClone(branch);
  const query = "ticket R07";
  const page = search(branch, { query });
  assert.equal(page.order, "newest");
  assert.deepEqual(ids(page), ["tool", "fact", "previous"]);
  assert.deepEqual(ids(search(branch, { query, order: "oldest" })), ["previous", "fact", "tool"]);
  assert.deepEqual(JSON.parse(search(branch, { id: request.id }).text), request);
  assert.deepEqual(branch, original);

  branch.push({ type: "message", id: "reply", message: { role: "assistant", content: [{ type: "text", text: "Done." }] } });
  assert.deepEqual(ids(search(branch, { query })), ["previous", "fact", "active", "tool"]);
  branch.push(user("next", "What was the original report?"));
  assert.deepEqual(ids(search(branch, { query })), ["previous", "fact", "active", "tool"]);
});

test("a request cannot supply its own evidence or suppress a broader historical match", () => {
  const query = "release gate";
  const request = user("request", "Check the latest release gate.");
  assert.deepEqual(search([request], { query }), {
    matches: [], nextOffset: null, total: 0, match: "all_terms", order: "newest"
  });
  const result = { type: "message", id: "evidence", message: {
    role: "toolResult", toolName: "inspect", content: "The gate for release is green." } };
  const page = search([result, request], { query });
  assert.deepEqual(ids(page), ["evidence"]);
  assert.equal(page.match, "all_terms");
  assert.equal(page.total, 1);
  assert.deepEqual(search([result], { query }), recall([result], { query }));
  assert.deepEqual(ids(recall([request], { query })), ["request"]);
});

test("omitting the active request precedes mixed links, totals and pagination in either order", () => {
  const query = "release gate";
  const history = [...rows.slice(0, 6), user("related", "The gate for release is green.")];
  for (const prompt of ["Which release gate?", "Which gate for release?"]) {
    const branch = [...history, user("active", prompt)];
    for (const order of ["oldest", "newest"]) {
      for (const offset of [0, 6, 12]) {
        const params = { query, order, offset };
        assert.deepEqual(search(branch, params), recall(history, params));
      }
    }
  }
  const exact = search([...rows.slice(0, 6), user("active", "Which release gate?")], { query });
  assert.equal(exact.total, 6);
  assert.equal(exact.nextOffset, null);
});

test("a reply withdrawn by Pi before retrying does not end the active request", () => {
  const request = user("active", "What is the latest release gate?");
  const interrupted = { type: "message", id: "partial", message: { role: "assistant", stopReason: "length",
    content: [{ type: "thinking", thinking: "..." }] } };
  const branch = [...rows, request, interrupted,
    { type: "context_edit", id: "edit", targetId: interrupted.id, replacement: null },
    { type: "compaction", id: "cut", summary: "Recovery" },
    { type: "message", id: "call", message: { role: "assistant", content: [
      { type: "toolCall", name: "longfold_recall", arguments: { query: "release gate" } }] } }];
  const query = "release gate";
  const page = search(branch, { query });
  assert.equal(page.order, "newest");
  assert.equal(page.total, rows.length);
  assert.equal(page.matches[0].id, "u13");
  assert.deepEqual(JSON.parse(search(branch, { id: interrupted.id }).text), interrupted);

  branch.push({ type: "context_edit", id: "restore", targetId: interrupted.id, replacement: { content: "Done." } });
  assert.equal(search(branch, { query }).total, rows.length + 1);
  assert.equal(search(branch, { query, order: "newest" }).matches[0].id, request.id);
});

test("edits guide ordering while the raw request stays readable", () => {
  const request = user("active", "Show the original release gate.");
  const branch = [...rows, request, { type: "context_edit", id: "edit", targetId: request.id,
    replacement: { content: "Show the latest release gate." } }];
  const page = search(branch, { query: "release gate" });
  assert.equal(page.order, "newest");
  assert.equal(page.matches[0].id, "u13");
  assert.deepEqual(JSON.parse(search(branch, { id: request.id }).text), request);
});

test("a comparison shows both ends on page one without changing the order or the cursor", () => {
  const query = "release gate";
  for (const prompt of ["Compare the original and current release gate.", "Show the latest and initial values.",
    "Which value was used originally and which is live now?", it.recall.history, it.recall.both]) {
    const branch = [...rows, user("active", prompt)];
    const original = structuredClone(branch);
    for (const order of [undefined, "oldest", "newest"]) {
      const first = search(branch, { query, order });
      const { latestMatch, earliestMatch, ...page } = first;
      assert.deepEqual(page, recall(rows, { query, order }));
      const opposite = order === "newest" ? "oldest" : "newest";
      assert.deepEqual(earliestMatch ?? latestMatch, recall(rows, { query, order: opposite }).matches[0]);
      assert.equal(order === "newest" ? latestMatch : earliestMatch, undefined);
      const seen = ids(page);
      let offset = page.nextOffset;
      while (offset !== null) {
        const next = search(branch, { query, order, offset });
        assert.deepEqual(next, recall(rows, { query, order, offset }));
        seen.push(...ids(next));
        offset = next.nextOffset;
      }
      assert.deepEqual(seen, (order === "newest" ? rows.toReversed() : rows).map(r => r.id));
    }
    assert.deepEqual(branch, original);
  }
});

test("comparison previews use the winning match set, including mixed user lines and loose tool results", () => {
  const query = "release gate";
  const request = user("active", "What was the original release gate and what is it now?");
  const loose = i => ({ type: "message", id: "result" + i, message: {
    role: "toolResult", toolName: "inspect", content: "The gate for release is green. " + i } });
  const related = user("update", "The gate for release is now blue.");
  for (const history of [
    [...rows, related, loose(0)], [related, ...rows], rows.map((_, i) => loose(i)),
    [...rows.map((_, i) => loose(i)), ...rows], [...rows, loose(1)]
  ]) {
    const branch = [...history, request];
    for (const order of ["oldest", "newest"]) {
      const { latestMatch, earliestMatch, ...first } = search(branch, { query, order });
      assert.deepEqual(first, recall(history, { query, order }));
      const end = earliestMatch ?? latestMatch;
      const opposite = order === "oldest" ? "newest" : "oldest";
      assert.deepEqual(end, recall(history, { query, order: opposite }).matches[0]);
      assert.deepEqual(JSON.parse(search(branch, { id: end.id }).text), history.find(e => e.id === end.id));
    }
  }
});

test("short comparisons and requests about one time do not add a preview", () => {
  const query = "release gate";
  const both = "What were the initial and latest values?";
  for (const length of [0, 1, 2, 6]) {
    const history = rows.slice(0, length);
    assert.deepEqual(search([...history, user("ask", both)], { query }), recall(history, { query }));
  }
  assert.equal(search([...rows.slice(0, 7), user("ask", both)], { query }).latestMatch.id, "u6");
  for (const prompt of ["What was the original status of the release gate?", "What was the previous state of release gate?",
    "Compare the previous and current plans.", "Read the original value of current-build.", "First check the current status.",
    "Follow the timeline.", it.recall.originalOnly, it.recall.neutral]) {
    assert.deepEqual(search([...rows, user("ask", prompt)], { query }), recall(rows, { query }));
  }
  const current = search([...rows, user("ask", "What is the current release gate?")], { query });
  assert.deepEqual(current, recall(rows, { query, order: "newest" }));
  const completed = [...rows, user("ask", both), { type: "message", id: "end", message: { role: "assistant", content: "Done." } }];
  assert.deepEqual(search(completed, { query }), recall(rows, { query }));
});
