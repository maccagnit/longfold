import test from "node:test";
import assert from "node:assert/strict";
import { repeatedStaticRead } from "../static-read.ts";

const name = "mcp__repo__read_fixed";
const event = { toolName: name, input: { line: 12, rev: "004" } };
function pairs(n) {
  return Array.from({ length: n }, (_, i) => [
    { type: "message", message: { role: "assistant", content: [
      { type: "toolCall", id: "c" + i, name, arguments: { rev: "004", line: 12 } }] } },
    { type: "message", message: { role: "toolResult", toolName: name, toolCallId: "c" + i,
      isError: false, content: [{ type: "text", text: "same" }], details: { n: 1 } } },
  ]).flat();
}
const blocked = (history, next = event) => repeatedStaticRead(history, next, [name]);
test("no default, wildcard, or prefix matching", () => {
  for (const allowed of [undefined, [], ["*"], ["mcp__repo*"], ["read_fixed"], name]) {
    assert.equal(repeatedStaticRead(pairs(4), event, allowed), false);
  }
});
test("fourth attempt, three matching complete calls, canonical arguments", () => {
  assert.equal(blocked(pairs(3)), true);
  assert.equal(blocked(pairs(2)), false);
  assert.equal(blocked(pairs(3), { ...event, input: { ...event.input, rev: "4" } }), false);
  assert.equal(blocked(pairs(3), { ...event, parentToolCallId: "parent" }), false);
});
test("compaction is transparent, a user turn starts fresh", () => {
  const x = pairs(3);
  x.splice(2, 0, { type: "compaction" });
  assert.equal(blocked(x), true);
  x.push({ type: "message", message: { role: "user", content: "again" } });
  assert.equal(blocked(x), false);
});
test("any change in operation, output, detail or error state allows the next call", () => {
  for (const edit of [
    x => { x[3].message.details.n++; },
    x => { x[3].message.content[0].text = "new"; },
    x => { x[3].message.toolName = "other"; },
    x => { x[3].message.isError = true; },
    x => { x[2].message.content[0].arguments.rev = "4"; },
    x => { x[3].message.parentToolCallId = "z"; },
    x => { x[3].message.toolCallId = "c0"; },
    x => { x[3].message.toolCallId = "unknown"; },
    x => { x[3].message.content = [{ type: "image", data: "AA==" }]; },
  ]) {
    const p = pairs(3);
    edit(p);
    assert.equal(blocked(p), false);
  }
});
test("a single assistant batch with three completed reads is detected", () => {
  const x = pairs(3);
  x[0].message.content.push(...x[2].message.content, ...x[4].message.content);
  assert.equal(blocked([x[0],x[1],x[3],x[5]]), true);
});
