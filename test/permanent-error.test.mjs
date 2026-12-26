import test from "node:test";
import assert from "node:assert/strict";
import { readErrorRules } from "../config.ts";
import { repeatedPermanentError } from "../permanent-error.ts";

const user = { type: "message", message: { role: "user", content: "Try a preview." } };
const name = "mcp__test__preview";
const text = "Permanent error. Resource not available.";
const base = { tool: name, message: text, scope: ["project", "revision"] };
const scope = { project: { product: "A", track: "B" }, revision: "00" };
const event = { toolName: name, input: { ...scope, edit: "third" } };
function pair(id, args = {}, changes = {}, tool = name) {
  return [
    { type: "message", message: { role: "assistant", content: [{ type: "toolCall", id, name: tool, arguments: { ...scope, ...args } }] } },
    { type: "message", message: { role: "toolResult", toolCallId: id, toolName: tool, content: [{ type: "text", text }], isError: true, ...changes } },
  ];
}
const a = pair("a", { edit: "first" });
const b = pair("b", { edit: "second", project: { track: "B", product: "A" } });
const branch = [user, ...a, ...b];
const stop = (history = branch, target = event, rule = {}) =>
  repeatedPermanentError(history, target, readErrorRules([{ ...base, ...rule }]));
test("opt-in, literal names, nonempty scope, explicit policy only", () => {
  assert.equal(repeatedPermanentError(branch, event), undefined);
  assert.deepEqual(readErrorRules(null), []);
  for (const patch of [{ tool: "*" }, { tool: "" }, { message: "" }, { message: " " }, { message: {} },
    { scope: [] }, { scope: ["*"] }, { scope: ["project","project"] }, { scope: [1] }, { scope: ["__proto__"] },
    { maxFailures: 0 }, { maxFailures: -1 }, { maxFailures: 4 }, { maxFailures: "1" }]) {
    assert.equal(stop(branch, event, patch), undefined);
  }
  assert.equal(stop(branch, event, { tool: "other" }), undefined);
});
test("counts identical stable errors on different calls to the same scope", () => {
  assert.deepEqual(stop(), { count: 2 });
  assert.equal(stop([user, ...a]), undefined);
  assert.deepEqual(stop([user, ...a], event, { maxFailures: 1 }), { count: 1 });
  assert.equal(stop(branch, event, { maxFailures: 3 }), undefined);
  assert.deepEqual(stop([...branch, ...pair("c")], event, { maxFailures: 3 }), { count: 3 });
  assert.deepEqual(stop([user, ...a, { type:"compaction" }, ...pair("read", {}, { isError: false }, "look"), ...b]), { count: 2 });
});
test("scope is type-sensitive and must be present on every call", () => {
  for (const args of [{ revision: 0 }, { revision: "" }, { revision: "0" }, { project: null }, { project: { product:"A" } }]) {
    assert.equal(stop(branch, { ...event, input: { ...scope, ...args } }), undefined);
    assert.equal(stop([user, ...a, ...pair("x", args)]), undefined);
  }
  assert.equal(stop(branch, { ...event, input: { project: scope.project } }), undefined);
  assert.equal(stop([user, ...a, ...pair("x", { project: undefined })]), undefined);
  const fields = { revision: 0, project: false };
  assert.deepEqual(stop([user, ...pair("a", fields), ...pair("b", fields)], { ...event, input: fields }), {count:2});
});
test("does not mistake successful, temporary, multimodal or structured changes for matching errors", () => {
  for (const changes of [{ isError: false }, { isError: undefined }, { isError: "true" }, { content: "Timeout" },
    { content: text + " Try again." }, { content: [{ type: "image", data: text }] },
    { content: [{type:"text",text},{type:"text",text:"other"}] }, { details: { new: "resource" } }]) {
    assert.equal(stop([user, ...a, ...pair("x", {}, changes)]), undefined);
    assert.equal(stop([user, ...a, ...pair("x", {}, changes), ...b]), undefined);
  }
  assert.equal(stop([...branch, ...pair("success", {}, { isError: false })]), undefined);
});
test("new user turn, nested calls, bad pairing and reused ids cannot trigger a stop", () => {
  for (const h of [[...a, ...b], [...branch, user], [user, ...a, user, ...b], [user, ...a, ...a],
    [user, ...a, b[1]], [user, ...a, ...pair("x", {}, { toolName:"wrong" })], [user, ...a, ...pair("x", {}, { parentToolCallId:"nested" })],
    [user, ...a, ...b, b[1]]]) assert.equal(stop(h), undefined);
  assert.equal(stop(branch, { ...event, parentToolCallId:"x" }), undefined);
  assert.equal(stop(branch, { ...event, toolName:"look" }), undefined);
});
test("only the limit is returned, with no error content, identifiers or arguments", () => {
  const x = structuredClone(branch), before = JSON.stringify(x);
  assert.equal(JSON.stringify(stop(x)), '{"count":2}');
  assert.equal(JSON.stringify(x), before);
});
