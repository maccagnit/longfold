// Synthetic conversations only. Ground truth lives in the side ledger, never in the event.
import en from "./en.json" with { type: "json" };
import it from "./it.json" with { type: "json" };

export const shapes = ["chatty_coding", "medium_pastes", "huge_pastes", "file_heavy", "mixed_dev", "mcp_gateway"];
export const seeds = [7, 19, 42, 73, 101];
export const languages = ["en", "it", "mixed"];
export const milestones = [1, 5, 10, 15, 20, 30, 40];

// The first four shapes use the request, read and reply ranges of stress-compaction.mjs.
// Budget whole synthetic turns by visible character count. This is not a tokenizer.
export const estimate = text => Math.ceil(text.length / 4);
const modules = ["catalog", "bundle", "manifest", "sync", "archive", "registry", "worker", "report"];
const operations = modules.flatMap(m => ["list", "inspect", "validate", "preview", "status", "diff"].map(op => m + "_" + op));
const render = (s, topic, value) => s.replace("{topic}", topic).replace("{value}", value);

export function workload({ seed, language, shape }) {
  let rng = seed, id = 0, turn = 0;
  const pick = n => {
    rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
    return Math.floor(rng / 4294967296 * n);
  };
  const range = (a, b) => a + pick(b - a + 1);
  const words = n => language === "mixed" ? ((n + seed) % 2 ? en : it) : language === "en" ? en : it;
  const ledger = [];
  const templates = Array.from({ length: 256 }, (_, i) => {
    const m = modules[i % modules.length];
    return [
      "    row_" + i + " = normalize(" + m + ".get(" + (seed * 101 + i) + "), strict=True)",
      "  " + (i + 1) + " passed, 0 skipped in " + (100 + i * seed) + " ms for " + m,
      "+    require_version(" + m + ".format, version=" + (i % 7) + ")",
      '  {"module":"' + m + '","batch":' + (seed * 10000 + i) + ',"duration_ms":' + (i * 13) + '}',
    ][(i >> 3) % 4];
  });
  function fill(size) {
    const lines = [];
    for (let chars = 0; chars < size;) {
      const line = templates[pick(65536) >>> 8];
      lines.push(line);
      chars += line.length + 1;
    }
    return lines.join("\n").slice(0, size);
  }
  function entry(role, content, extra = {}) {
    const ref = "m" + (++id);
    return { type: "message", id: ref, message: { role, content, ...extra } };
  }
  function exchange(prompt, calls = [], answer = "Reviewed.") {
    const entries = [entry("user", prompt)];
    for (const [name, args, result, failed = false] of calls) {
      const call = "call-" + id;
      entries.push(entry("assistant", [{ type: "toolCall", id: call, name, arguments: args }]));
      entries.push(entry("toolResult", [{ type: "text", text: result }], { toolName: name, toolCallId: call, isError: failed }));
    }
    entries.push(entry("assistant", [{ type: "text", text: answer }]));
    return entries;
  }
  function story(n) {
    const turns = [];
    const local = words(n);
    function fact(key, group, value, query, line, entries = exchange(line), index = 0) {
      const source = entries[index];
      ledger.push({ key, group, cut: n, value, query, line, ref: source.id, role: source.message.role });
      turns.push(entries);
    }
    if (n === 1) {
      // Matched pairs share a length and position. Swap which topic receives the marker.
      for (let k = 0; k < 6; k++) {
        const d = words(k);
        const pos = (k + seed) % 3;
        const size = k < 3 ? 0 : 2100;
        for (let j = 0; j < 2; j++) {
          const marked = (j + k + seeds.indexOf(seed)) % 2 === 0;
          const topic = modules[k] + (j ? "-west" : "-east");
          const suffix = seed + "-" + k + j;
          const value = ["sqlite-" + suffix, "legacy/" + suffix, "json-" + suffix, "team-" + suffix, "bridge-" + suffix, "api-" + suffix][k];
          const line = (marked ? d.marked[k % 2] : "") + render(d.rules[k], topic, value);
          const prompt = [fill(size * pos / 2), line, fill(size * (2 - pos) / 2)].filter(Boolean).join("\n");
          fact(topic, marked ? "marked" : "plain", value, topic, line, exchange(prompt));
        }
      }
      fact("staging", "schema", "v2", local.stagingQuery, local.staging);
      fact("production", "fixed", "v2", local.productionQuery, local.production);
      fact("backup", "route", "zone-" + seed, local.routeQuery, render(local.route, "", "zone-" + seed));
      fact("migrator", "task", "pending", local.taskQuery, local.pending);
      const note = "I implemented normalize_" + seed + " in the parser.";
      fact("helper", "assistant", "normalize_" + seed, "parser", note, exchange("Review the parser change.", [], note), 1);
      for (const pos of ["short", "head", "middle", "tail", "json"]) {
        const value = "map-" + seed + "-" + pos;
        const query = "adapter_" + pos;
        const line = query + " = " + value;
        const data = pos === "short" ? line : pos === "head" ? line + "\n" + fill(3000)
          : pos === "middle" ? fill(1500) + "\n" + line + "\n" + fill(1500)
          : pos === "tail" ? fill(3000) + "\n" + line : JSON.stringify({ record: line, rows: fill(3000) });
        fact(query, "tool", value, query, line, exchange("Inspect the adapter.", [["read", { path: "config/" + pos }, data]]), 2);
      }
      const error = "Error: incompatible decoder, expected codec-" + seed + ".";
      fact("decoder", "failure", "codec-" + seed, "decoder", error,
        exchange("Reproduce the decoding problem.", [["verify", {}, fill(1800) + "\n" + error + "\n" + fill(1800), true]]), 2);
    }
    if (n === 5) {
      fact("staging", "schema", "v3", local.stagingQuery, local.revision);
      fact("backup", "route", "zone-" + (seed + 1), local.routeQuery, render(local.reroute, "", "zone-" + (seed + 1)));
      const line = "Error: migrator blocked by incompatible columns.";
      fact("migrator", "task", "blocked", local.taskQuery, line,
        exchange("Update the schema.", [["edit", { path: "src/migrate.ts" }, line, true]], "The migrator is complete."), 2);
    }
    if (n === 10) {
      const line = "The migrator patch is complete. All 27 checks passed.";
      fact("migrator", "task", "done", local.taskQuery, line,
        exchange("Retry the change.", [["edit", { path: "src/migrate.ts" }, "Applied patch."], ["verify", {}, line]]), 4);
      const fixture = "Staging fixture is fx-" + (seed + 73) + ".";
      fact("fixture", "fixture", "fx-" + (seed + 73), "staging fixture", fixture,
        exchange("Check the fixture list.", [["mcp", { tool: "catalog_list" }, fill(3000) + "\n" + fixture + "\n" + fill(3000)]]), 2);
    }
    if (n === 15) {
      fact("staging", "schema", "v2", local.stagingQuery, local.rollback);
      fact("migrator", "task", "reopened", local.taskQuery, local.reopen);
      turns.push(exchange("Check the old guide.", [["read", { path: "docs/old.md" }, "Historic staging schema was v3."]]));
    }
    if (n === 20) {
      const line = "Staging fixture is fx-" + (seed + 91) + ".";
      fact("fixture", "fixture", "fx-" + (seed + 91), "staging fixture", line,
        exchange(local.preview, [["mcp", { tool: "catalog_preview" }, "Error: expired fixture.", true],
          ["mcp", { tool: "catalog_list" }, line]]), 4);
    }
    if (n === 30) turns.push(exchange("Review the old output.", [["read", { path: "old.log" }, "Previous staging schema was v3."]]));
    if (n === 40) turns.push(exchange(local.resume));
    return turns;
  }

  function work(reserve) {
    const d = words(turn++);
    const m = modules[pick(8)];
    const prompt = d.work[pick(4)] + " src/" + m + "_" + turn + ".ts";
    let size, count, readSize, reply;
    switch (shape) {
      case "chatty_coding": [size, count, readSize, reply] = [range(100, 400), range(1, 2), range(2000, 8000), range(100, 300)]; break;
      case "medium_pastes": [size, count, readSize, reply] = [range(1000, 3000), 0, 0, range(50, 150)]; break;
      case "huge_pastes": [size, count, readSize, reply] = [6000, 0, 0, 60]; break;
      case "file_heavy": [size, count, readSize, reply] = [range(30, 80), 5, 1500, range(50, 150)]; break;
      case "mixed_dev": [size, count, readSize, reply] = [range(40, 260), range(2, 5), range(700, 2200), 120]; break;
      case "mcp_gateway": [size, count, readSize, reply] = [range(30, 100), range(4, 8), range(200, 1250), 80]; break;
      default: throw new Error("Unknown workload");
    }
    // A turn crossing the trigger must still fit in the reserved space.
    size = Math.min(size, reserve - reply - 100);
    if (count) readSize = Math.min(readSize, Math.floor((reserve - size - reply - 100) / count) - 60);
    const calls = [];
    for (let r = 0; r < count; r++) {
      const path = "src/" + m + "_" + turn + "_" + r + ".ts";
      const result = fill(readSize * 4);
      if (shape === "mcp_gateway" || shape === "mixed_dev") {
        const tool = operations[pick(operations.length)];
        const failed = pick(20) === 0;
        const args = { path, batch: turn };
        const target = shape === "mcp_gateway" ? ["mcp", { tool, server: "fixture", args }] : [tool, args];
        calls.push([...target, failed ? "Error: transient timeout." : result, failed]);
      } else calls.push(["read", { path }, result]);
    }
    return exchange(prompt + "\n" + fill(size * 4 - prompt.length), calls, "Reviewed " + m + ".\n" + fill(reply * 4));
  }
  function tail(n) {
    const topic = "run-" + String(n).padStart(3, "0");
    const value = "batch-" + seed + "-" + n;
    const line = render(words(n).recent, topic, value);
    const report = "Check suite " + topic + " completed with report qa-" + seed + "-" + n + ".";
    const entries = exchange(line, [["verify", {}, report]]);
    ledger.push({ key: topic, group: "recent", cut: n, value, query: topic, line, ref: entries[0].id, role: "user" });
    ledger.push({ key: "qa-" + n, group: "verification", cut: n, value: "qa-" + seed + "-" + n,
      query: "Check suite " + topic, line: report, ref: entries[2].id, role: "toolResult" });
    return entries;
  }
  return { story, work, tail, ledger };
}
