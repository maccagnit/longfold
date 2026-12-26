import test from "node:test";
import assert from "node:assert/strict";
import { readParameterRules } from "../config.ts";
import { checkToolParameter } from "../parameter-guard.ts";
const rules = [{tool:"fixture_lookup",field:"oggetto"}];
const bad = "private-fixture\n</parameter";
const ev = (text = bad) => ({ toolName:"fixture_lookup", input:{oggetto:text} });
const msg = (role, data = {}) => ({type:"message", message:{role,...data}});
const user = msg("user");
const block = checkToolParameter([user],ev(),rules);
function after(text=bad, error=block.reason) {
  return [user,msg("assistant",{content:[{type:"toolCall",id:"a",name:"fixture_lookup",arguments:ev(text).input}]}),
    msg("toolResult",{toolName:"fixture_lookup",toolCallId:"a",isError:true,content:[{type:"text",text:error}]})];
}
test("ignores absent, malformed, unsafe and duplicate settings",()=>{
  assert.deepEqual(readParameterRules(null),[]);
  assert.deepEqual(readParameterRules([null,{},[],undefined,...rules,...rules,
    {tool:"*",field:"oggetto"},{tool:"a",field:"__proto__"},{tool:"a",field:6}]), rules);
});
test("disabled by default, does not alter arguments or echo values",()=>{
  const e=ev(),input=JSON.stringify(e);
  assert.equal(checkToolParameter([user],e),undefined);
  assert.equal(block.block,true); assert(!block.terminate);
  assert(!block.reason.includes("private-fixture"));
  assert.equal(checkToolParameter([user],e,rules).reason,block.reason);
  assert.equal(JSON.stringify(e),input);
});
test("detects partial and complete closing tags after a line break",()=>{
  for (const x of [bad,bad+">", "x\r\n  </parameter>\t ", "x\n</parameter\n"])
    assert(checkToolParameter([],ev(x),rules)?.block);
});
test("does not generalize to other names, fields, nested values, types or child calls",()=>{
  for(const x of [{...ev(),toolName:"fixture_lookups"},{...ev(),parentToolCallId:"c"},{...ev(),input:{body:bad}},
    {...ev(),input:Object.create({oggetto:bad})},ev(null),ev({oggetto:bad}),ev([bad]),ev(123),ev(false)])
    assert.equal(checkToolParameter([user],x,rules),undefined);
});
test("normal values and in-line markup are unchanged",()=>{
  for(const x of ["", "Orione","abc</parameter>","</parameter>","a\nb","a\n</parameter>\nmore","x\n</parameterX>"])
    assert.equal(checkToolParameter([user],ev(x),rules),undefined);
});
test("second invalid attempt stops even with another value",()=>{
  assert.equal(checkToolParameter(after(),ev("else\n</parameter"),rules).terminate,true);
  assert.equal(checkToolParameter(after(),ev("Orione"),rules),undefined);
});
test("requires matching call, result and exact previous warning",()=>{
  const missing=after(); missing[2].message.toolCallId="else";
  for(const branch of [missing,after("clean"),after(bad,"some other error"),after().slice(1),[user,after()[2]]])
    assert(!checkToolParameter(branch,ev(),rules).terminate);
});
test("new user or successful same tool resets, unrelated calls do not",()=>{
  const success=msg("toolResult",{toolName:"fixture_lookup",toolCallId:"other",isError:false});
  assert(!checkToolParameter([...after(),success],ev(),rules).terminate);
  assert(!checkToolParameter([...after(),user],ev(),rules).terminate);
  assert(checkToolParameter([...after(),msg("toolResult",{toolName:"other",isError:false})],ev(),rules).terminate);
});
