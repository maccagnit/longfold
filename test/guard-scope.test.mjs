import assert from "node:assert/strict";
import test from "node:test";
import { guardsEnabled, readErrorRules, readParameterRules } from "../config.ts";
import { repeatedStaticRead } from "../static-read.ts";
import { repeatedPermanentError } from "../permanent-error.ts";
import { checkToolParameter } from "../parameter-guard.ts";

const user = { type: "message", message: { role: "user", content: "fixture" } };
function pair(id, args, details, tool = "mcp", isError = false, text = "same") {
  return [
    { type: "message", message: { role: "assistant", content: [{ type: "toolCall", id, name: tool, arguments: args }] } },
    { type: "message", message: { role: "toolResult", toolCallId: id, toolName: tool,
      isError, content: [{ type: "text", text }], details } },
  ];
}
const event = (input, toolName = "mcp") => ({ toolName, input });
function staticStop(input, details, tool = "mcp") {
  const branch = [user, ...["a", "b", "c"].flatMap(id => pair(id, input, details, tool))];
  return repeatedStaticRead(branch, event(input, tool), [tool]);
}

test("guard allowlist uses the complete provider and model at the current call", () => {
  const model = { provider: "local", id: "fast" };
  assert(guardsEnabled(undefined, model));
  assert(guardsEnabled(["local/fast"], model));
  for (const list of [[], null, false, "local/fast", ["local/*"], ["remote/fast"], ["local/fast2"]])
    assert.equal(guardsEnabled(list, model), false);
  assert.equal(guardsEnabled(["local/fast"], undefined), false);
});

test("MCP schema and instructions require a successful, matching metadata result", () => {
  assert(staticStop({ describe: "lookup", server: "fixture" }, { mode: "describe" }));
  assert(staticStop({ instructions: "fixture" }, { mode: "instructions" }));
  for (const details of [undefined, {}, { mode: "call" }, { mode: "describe", error: "server_backoff" }])
    assert.equal(staticStop({ describe: "lookup" }, details), false);
});

test("MCP execution, polling, searches, mixed and malformed inputs are never static", () => {
  for (const args of [{}, { tool: "poll" }, { search: "lookup" }, { server: "test" }, { connect: "test" },
    { action: "status" }, { describe: "lookup", tool: "run" }, { instructions: "test", action: "install" },
    { describe: "lookup", args: {} }, { describe: "x", server: null }, { describe: " " }, null, []])
    assert.equal(staticStop(args, { mode: "describe" }), false);
});
test("recall by fixed entry is static, phrase search is live", () => {
  assert(staticStop({ id: "p", offset: 0 }, undefined, "longfold_recall"));
  for (const input of [{ query: "x" }, { id: "p", query: "x" }, { id: "" }])
    assert.equal(staticStop(input, undefined, "longfold_recall"), false);
});

const rules = readErrorRules(["tool_not_found", "server_not_found", "server_disabled"]
  .map(mcpError => ({ tool: "mcp", mcpError })));
const request = { tool: "lookup", server: "s" };
const error = { mode: "call", requestedTool: "lookup", error: "tool_not_found" };
const history = [user, ...pair("a", { ...request, args: { n: 1 } }, error),
  ...pair("b", { ...request, args: { n: 2 } }, error)];
const stopped = (h = history, input = request) => repeatedPermanentError(h, event(input), rules);

test("only explicitly configured MCP lookup failures count, even if the gateway reports a normal tool result", () => {
  assert.equal(rules.length, 3);
  assert.deepEqual(stopped(), { count: 2 });
  for (const rule of [{ tool: "mcp", mcpError: "timeout" }, { tool: "other", mcpError: "tool_not_found" },
    { ...rules[0], message: "x" }, { ...rules[0], scope: ["server"] }, { ...rules[0], maxFailures: 5 }])
    assert.deepEqual(readErrorRules([rule]), []);
  for (const mcpError of ["server_not_found", "server_disabled"]) {
    const d = { ...error, error: mcpError, server: "s" };
    assert(stopped([user, ...pair("a", request, d), ...pair("b", request, d)]));
  }
});
test("correction, change of operation or server, mixed inputs and new user reset MCP retries", () => {
  for (const input of [{ tool: "lookup" }, { ...request, server: "new" }, { ...request, tool: "new" },
    { describe: "lookup", server: "s" }, { ...request, action: "other" }, { ...request, cancelTask: "id" }])
    assert.equal(stopped(history, input), undefined);
  assert.equal(stopped([...history, user]), undefined);
  assert.equal(stopped([...history, ...pair("ok", request, { mode: "call" })]), undefined);
});
test("transient, changed or cross-target metadata never triggers an MCP lookup stop", () => {
  for (const d of [{ ...error, server: "new" }, { ...error, requestedTool: "other" }, { ...error, mode: "search" },
    { mode: "call", error: "server_backoff" }, { mode: "call", error: "timeout" }, undefined]) {
    assert.equal(stopped([user, ...pair("a", request, d), ...pair("b", request, d)]), undefined);
  }
  assert.equal(stopped([...history, ...pair("c", request, { ...error, suggestions: ["different"] })]), undefined);
});
test("MCP schema lookup and execution have separate budgets", () => {
  const query = { describe: "lookup" };
  const failed = { ...error, mode: "describe" };
  const h = [user, ...pair("a", query, failed), ...pair("b", query, failed)];
  assert.deepEqual(stopped(h, query), { count: 2 });
  assert.equal(stopped(h, { tool: "lookup" }), undefined);
});

const rule = { tool: "mcp", mcpTool: "lookup", field: "reference" };
const nested = readParameterRules([rule, rule, { ...rule, mcpTool: "*" }, { ...rule, tool: "other" }]);
const bad = "fixture-secret\n</parameter>";
const malformed = { ...request, args: { reference: bad } };
const check = (args, history = [user]) => checkToolParameter(history, event(args), nested);
test("MCP arguments support objects and serialized objects without changing the original", () => {
  assert.deepEqual(nested, [rule]);
  for (const args of [malformed.args, JSON.stringify(malformed.args)]) {
    const input = { ...request, args };
    const before = JSON.stringify(input);
    const result = check(input);
    assert(result.block && !result.terminate);
    assert.equal(result.reason.includes("fixture-secret"), false);
    assert.equal(JSON.stringify(input), before);
  }
});
test("nested checks ignore unselected tools, fields, nested values, free text and invalid JSON", () => {
  for (const a of [{ ...malformed, tool: "other" }, { ...malformed, action: "other" },
    { ...request, reference: bad }, { ...request, args: { body: bad } }, { ...request, args: "invalid" },
    { ...request, args: { reference: { text: bad } } }, { ...request, args: { reference: "ok" } }])
    assert.equal(check(a), undefined);
});
test("only the same malformed field at the same MCP target exhausts the retry", () => {
  const h = [user, ...pair("x", malformed, {}, "mcp", true, check(malformed).reason)];
  assert(check(malformed, h).terminate);
  assert(!check({ ...malformed, server: "other" }, h).terminate);
  assert.equal(check({ ...request, args: { reference: "fixed" } }, h), undefined);
});
