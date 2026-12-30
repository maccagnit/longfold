// Independent source ledger. Repeated wording must resolve to the most recent entry ID.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { messageText } from "../../compact.ts";
import { compactSpan, byId, checkReferences, score } from "./measure.mjs";
import { estimate } from "./workload.mjs";
import phrases from "./task-phrases.json" with { type: "json" };

const names = ["batch-east", "batch-west", "invoice export", "CHG-48", "CHG-481", "search/api", "build.cache", "archive-02"];
const transitions = [0, 1, 2, 3, 1, 2, 3, 2];
const states = ["pending", "blocked", "done", "reopened"];

async function run(count, style, language) {
  let branch = [], previous, tail = [], id = 0;
  const ledger = [], rows = [], originals = new Map(), sources = new Map();
  function add(role, content, other = {}) {
    const e = { type: "message", id: "m" + (++id), message: { role, content, timestamp: id, ...other } };
    originals.set(e.id, JSON.stringify(e));
    sources.set(e.id, e);
    branch.push(e);
    return e.id;
  }
  function result(tool, text, isError) {
    const call = "call-" + id;
    add("assistant", [{ type: "toolCall", name: tool, arguments: {}, id: call }]);
    return add("toolResult", [{ type: "text", text }], { toolName: tool, toolCallId: call, isError });
  }
  for (let n = 1; n <= 40; n++) {
    const start = branch.length;
    for (const [j, key] of names.slice(0, count).entries()) {
      // Only the first transition is simultaneous. Later updates are interleaved.
      const turn = transitions.findIndex((_, i) => n === (i ? 5 * i + j % 4 : 1));
      if (turn < 0) continue;
      const state = transitions[turn];
      const d = phrases[language === "mixed" ? ((turn + j) % 2 ? "it" : "en") : language];
      const template = style === "switch" ? (turn < 3 ? "direct" : "prose") : style;
      const say = s => s.replace("{name}", key);
      const line = say(d[template][state]);
      const tool = state === 1 || state === 2;
      if (tool) add("user", "Run the next verification.");
      const ref = tool ? result("verify", line, state === 1) : add("user", line);
      ledger.push({ key, ref, line, value: states[state], cut: n });
      // Neither a historical document, a question nor a confident reply changes the ledger.
      result("read", say(state === 2 ? d.blocked : d.claim), false);
      add("assistant", [{ type: "text", text: say(state === 2 ? d.blocked : d.claim) }]);
      add("user", say(d.check));
    }
    // Long enough to rotate the request budget and compete for evidence on every cut.
    for (let k = 0; k < 18; k++) {
      add("user", "Review batch " + n + "." + k + ". " + "Check the new build inputs and file permissions. ".repeat(7));
      result("verify", ("Error: missing environment for shard " + k + "\n").repeat(85), true);
    }
    const span = [...tail, ...branch.slice(start)];
    add("user", "Continue reviewing the changes.");
    tail = branch.slice(-1);
    const before = estimate(previous?.summary ?? "") + [...span, ...tail].reduce((a,e) => a + estimate(messageText(e.message)), 0);
    const { checkpoint } = await compactSpan(branch, span, tail, previous, before, false);
    checkReferences(checkpoint.details.state, sources);
    const { pins, evidence } = checkpoint.details.state;
    const tagged = [...pins, ...evidence].filter(p => p.task);
    const updates = tagged.filter(p => !p.task.earlier);
    const explicit = updates.filter(p => !p.task.previous);
    for (const p of updates) if (p.task.previous) {
      assert.ok(sources.has(p.task.previous));
      assert.ok(sources.get(p.task.previous).message.timestamp < sources.get(p.ref).message.timestamp);
      assert.ok(checkpoint.summary.includes("verify status against " + p.task.previous + "]\n" + p.text));
    }
    const scores = score(ledger, checkpoint, new Set(), branch, false);
    const current = new Set(scores.map(s => s.ref));
    rows.push({ n, tokens: checkpoint.details.metrics.checkpointEstimate, scores: scores.map(s => ({
      key: s.key, value: s.value, ref: s.ref, visible: s.visible, oldConflict: s.oldConflict,
      marked: explicit.some(p => p.ref === s.ref && checkpoint.summary.includes("[" + p.ref + ";")),
      related: updates.some(p => p.ref === s.ref && p.task.previous),
    })), staleTags: explicit.filter(p => !current.has(p.ref) && ledger.some(f => f.ref === p.ref)).length,
      earlier: tagged.filter(p => p.task.earlier).length,
      falseTags: updates.filter(p => !ledger.some(f => f.ref === p.ref)).length });
    previous = { type: "compaction", id: "c" + n, ...checkpoint };
    branch.push(previous);
    if (n === 20) {
      branch = JSON.parse(JSON.stringify(branch));
      previous = branch.at(-1);
      tail = [branch.at(-2)];
    }
  }
  assert.equal(ledger.length, count * transitions.length);
  for (const f of ledger) byId(branch, f.ref, originals.get(f.ref));
  return { count, style, language, ledger, rows };
}

assert.ok(process.argv[2], "Provide an existing output directory");
const runs = [];
for (const count of [1, 4, 8]) for (const style of ["direct", "ticket", "prose", "switch"]) {
  for (const language of ["en", "it", "mixed"]) runs.push(await run(count, style, language));
}
writeFileSync(join(process.argv[2], "tasks.json"), JSON.stringify(runs) + "\n", { flag: "wx" });
console.log("Verified", runs.length, "task histories and", runs.length * 40, "checkpoints.");
