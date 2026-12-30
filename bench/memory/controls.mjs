// Controlled counterexamples. These transcripts have no dependency on the main workload.
import assert from "node:assert/strict";
import { makePlan, recall, messageText } from "../../compact.ts";
import { byId, compactSpan, search } from "./measure.mjs";
import { estimate } from "./workload.mjs";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const user = (id, content) => ({ id, type: "message", message: { role: "user", content } });
const reply = (id, text) => ({ id, type: "message", message: { role: "assistant", content: [{ type: "text", text }] } });

async function pressure(markers, explicit, equalLength) {
  const branch = [], rows = [];
  let previous, tail = [];
  for (let n = 1; n <= 40; n++) {
    const span = [...tail];
    function pair(id, line) {
      span.push(user(id, line), reply("a-" + id, "Understood."));
    }
    // The competing instructions below are each 97 ASCII characters.
    const normalize = s => equalLength ? s.padEnd(97) : s;
    if (n === 1) pair("initial", normalize("Decision: use the north cluster for the export job."));
    if (n === 5) pair("update", normalize((explicit ? "Correction" : "In passing") + ": use the south cluster for the export job."));
    for (let k = 0; k < 12; k++) {
      const prefix = k < markers ? "Decision" : "Planning";
      pair(n + "-" + k, prefix + ": keep the import worker for batch " + String(n * 12 + k).padStart(3, "0") +
        " compatible with both file formats until migration.");
    }
    // A long generated build report provides enough removable material at every step.
    const build = "module=" + n + " status=passed duration_ms=418\n";
    span.push(reply("report-" + n, build.repeat(3000)));
    const next = [user("u-" + n, "Continue with the next batch.")];
    branch.push(...span.slice(tail.length), ...next);
    const before = estimate(previous?.summary ?? "") + [...span, ...next].reduce((a,e) => a + estimate(messageText(e.message)), 0);
    const { checkpoint } = await compactSpan(branch, span, next, previous, before, false);
    previous = { type: "compaction", id: "c" + n, ...checkpoint };
    branch.push(previous);
    tail = next;
    rows.push({ n, initial: checkpoint.summary.includes("north cluster"), update: checkpoint.summary.includes("south cluster") });
  }
  return { markers, explicit, equalLength, firstMissingInitial: rows.find(r => !r.initial)?.n ?? null,
    firstMissingUpdate: rows.find(r => r.n >= 5 && !r.update)?.n ?? null,
    oldOnlyCuts: rows.filter(r => r.n >= 5 && r.initial && !r.update).length, rows };
}

const density = [];
for (const equal of [false, true]) for (const markers of [0, 4, 12]) {
  for (const explicit of [false, true]) density.push(await pressure(markers, explicit, equal));
}

const history = Array.from({ length: 8 }, (_, i) => user("id" + i, "Export batch status for revision " + i + "."));
const line = "Export batch status for revision 7.";
const page = search(history, { query: "export batch", ref: "id7", line });
assert.equal(page.rank, 8);
assert.ok(page.sufficient);
const long = user("long", "a".repeat(3920) + "📦".repeat(4400) + " complete");
const unicodePages = byId([long], long.id, JSON.stringify(long));
assert.throws(() => recall([long], { id: "other-branch" }), /not on current branch/);
const aliasHits = recall(history, { query: "outgoing job" }).total;
const a = reply("first", "Repeated status"), b = reply("second", "Repeated status");
const summary = { role: "branchSummary", summary: "Keep both import formats.", fromId: "old", timestamp: 7 };
function plan(m) {
  return makePlan({ branchEntries: [a, b, { type: "branch_summary", id: "return", summary: summary.summary }],
    preparation: { messagesToSummarize: [m], turnPrefixMessages: [] } });
}
const directRef = plan(a.message).candidates[0].ref;
const clonedRef = plan(structuredClone(a.message)).candidates[0].ref;
const branchSummaryPinned = plan(summary).pins.some(p => p.text.includes(summary.summary));
const results = { density, pageRank: page.rank, unicodePages, aliasHits, directRef, clonedRef, branchSummaryPinned };
writeFileSync(join(process.argv[2], "controls.json"), JSON.stringify(results) + "\n");
console.table(density.map(({ rows, ...counts }) => counts));
console.log({ pageRank: page.rank, unicodePages, aliasHits, directRef, clonedRef, branchSummaryPinned });
