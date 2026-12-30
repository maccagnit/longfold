import test from "node:test";
import assert from "node:assert/strict";
import { byId, checkReferences, score, search } from "./measure.mjs";
import { run, windows } from "./run.mjs";

const user = (id, content) => ({ type: "message", id, message: { role: "user", content } });

test("A rollback needs its new source even when the value is familiar", () => {
  const versions = ["v2", "v3", "v2"].map((value, i) => ({ key: "schema", value, line: value, ref: "s" + i }));
  function view(...indices) {
    const pins = indices.map(i => ({ ref: versions[i].ref, text: versions[i].line }));
    const checkpoint = { summary: "v2 v3", details: { state: { pins, evidence: [] } } };
    return score(versions, checkpoint, new Set(), [], false)[0];
  }
  assert.equal(view(0).visible, false);
  assert.equal(view(0, 2).oldConflict, false);
  assert.equal(view(0, 1, 2).oldConflict, true);
  assert.equal(view(1).visible, false);
  assert.equal(view(2).visible, true);
});

test("An ID hit with a distant answer does not count as a sufficient excerpt", () => {
  const input = user("a", "import queue\n" + "x".repeat(9000) + "\nMode is batch.");
  const found = search([input], { query: "import queue", ref: "a", line: "Mode is batch." });
  assert.equal(found.rank, 1);
  assert.equal(found.sufficient, false);
  assert.equal(byId([input], "a", JSON.stringify(input)), 3);
  assert.throws(() => byId([input], "a", JSON.stringify(user("a", "changed"))));
});

test("The verifier catches incorrect source attribution", () => {
  const sources = new Map([["a", user("a", "old")], ["b", user("b", "new")]]);
  assert.throws(() => checkReferences({ pins: [{ ref: "a", text: "new" }], evidence: [] }, sources));
});

test("Identical seeds reproduce transcripts, plans and scores independently of timings", async () => {
  const config = { seed: 7, shape: "mixed_dev", language: "mixed" };
  const a = await run(config, windows[0], 5);
  const b = await run(config, windows[0], 5);
  assert.equal(a.report.sha256, b.report.sha256);
  assert.deepEqual(a.trace, b.trace);
  const scores = r => r.report.rows.map(row => row.scores.map(({ lookup, ...s }) => [s, lookup?.rank]));
  assert.deepEqual(scores(a), scores(b));
  assert.equal(a.report.rows[0].scores.filter(s => s.tail).length, 2);
  assert.equal(a.report.rows[4].scores.find(s => s.key === "staging").value, "v3");
  assert.notEqual(a.report.sha256, (await run({ ...config, seed: 19 }, windows[0], 5)).report.sha256);
});
