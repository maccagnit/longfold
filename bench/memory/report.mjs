// Produce machine-readable analysis from saved observations, without re-running compaction.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2];
const read = name => JSON.parse(readFileSync(join(dir, name + ".json")));
const { jobs, cuts } = read("manifest");
const audit = read("audit");
const sessions = [], queries = [], history = [];
function csv(file, rows) {
  const keys = Object.keys(rows[0]);
  const cell = v => typeof v === "number" && !Number.isInteger(v) ? v.toFixed(5) : v ?? "";
  const lines = rows.map(r => keys.map(k => cell(r[k])).join(","));
  writeFileSync(join(dir, file), [keys.join(","), ...lines, ""].join("\n"));
}
function percentile(values, p) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a,b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (p === 0.5 && sorted.length % 2 === 0) return (sorted[mid - 1] + sorted[mid]) / 2;
  return sorted[Math.ceil(sorted.length * p) - 1];
}
for (const { name, settings, config } of jobs) {
  const { rows } = read(name);
  assert.ok(audit.some(r => r.name === name));
  assert.equal(rows.length, cuts);
  for (const { scores, duplicates, ...r } of rows) {
    const group = key => scores.filter(s => s.group === key && s.visible).length;
    const fact = key => scores.find(s => s.key === key);
    const status = s => !s ? "unseen" : s.tail ? "recent" : s.visible ? (s.oldConflict ? "both" : "current")
      : s.oldConflict ? "stale_only" : "absent";
    const run = { window: settings.window, ...config, n: r.n };
    sessions.push({ ...run, ...r, ...duplicates, marked: group("marked"), plain: group("plain"), tool: group("tool"),
      staging: status(fact("staging")), backup: status(fact("backup")), migrator: status(fact("migrator")),
      fixture: status(fact("fixture")), current: scores.filter(s => s.visible).length,
      tail: scores.filter(s => s.tail).length, targets: scores.length });
    for (const s of scores) if (s.lookup) {
      queries.push({ ...run, key: s.key, group: s.group, introduced: s.introduced, ref: s.ref, status: status(s), ...s.lookup });
    }
  }
}
for (let n = 1; n <= cuts; n++) {
  const series = r => r.window === 98304 && r.n === n;
  const rows = sessions.filter(series), probes = queries.filter(series);
  const total = field => rows.reduce((v, r) => v + r[field], 0);
  const median = field => percentile(rows.map(r => r[field]), 0.5);
  const misses = key => rows.filter(r => r[key] === "stale_only").length;
  history.push({ n, histories: rows.length, marked: total("marked"), plain: total("plain"),
    perGroup: rows.length * 6, tool: total("tool"), toolTargets: rows.length * 5,
    current: total("current"), recent: total("tail"), targets: total("targets"),
    stagingStaleOnly: misses("staging"), backupStaleOnly: misses("backup"), taskStaleOnly: misses("migrator"),
    checkpointP50: median("checkpointTokens"), roomP50: median("room"), compactP50ms: median("ms"),
    compactP95ms: percentile(rows.map(r => r.ms), 0.95), branchBytesP50: median("branchBytes"),
    queries: probes.length, firstHit: probes.filter(q => q.rank === 1).length,
    firstPage: probes.filter(q => q.rank && q.rank <= 6).length,
    useful: probes.filter(q => q.sufficient).length, lookupP50ms: percentile(probes.map(q => q.firstMs), 0.5) });
}
csv("summary.csv", history);
csv("sessions.csv", sessions);
csv("queries.csv", queries);
console.table(history.filter(r => r.queries).map(({ n, marked, plain, current, recent, targets, useful, queries }) =>
  ({ n, marked, plain, current, recent, targets, useful, queries })));
