import test from "node:test";
import assert from "node:assert/strict";
import italian from "./fixtures/it.json" with { type: "json" };
import { compact, makePlan, recall, boundPins } from "../compact.ts";
import { bootstrapCheckpoint, initEstimator } from "../init.ts";
import { failureRun, repeatedFailure } from "../loop.ts";
import { loadConfig } from "../config.ts";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtemp, writeFile, rm } from "node:fs/promises";

function event(messages, project=messages) {
  return { branchEntries:messages.map((message,i)=>({type:"message",id:"e"+i,message})),
    preparation:{messagesToSummarize:project,turnPrefixMessages:[],tokensBefore:96000,firstKeptEntryId:"tail"} };
}
const user=content=>({role:"user",content});
const result=content=>({role:"toolResult",content:[{type:"text",text:content}]});
test("init corrects the numeric part of Qwen logs without counting image bytes", () => {
  const count = m => Math.ceil((m.summary ?? (typeof m.content === "string" ? m.content : m.content[0].text)).length / 4);
  for (const model of [{ id: "local/qwen4-35b" }, { name: "Qwen3.8 27b" }, { id: "MY_QWEN3-8-27b" }]) {
    const estimate = initEstimator(count, model);
    assert.equal(estimate(user("abcdefghijkl")), 3);
    assert.equal(estimate(user("abcd12345678")), 9);
    const r = result("12345678");
    r.content.push({ type: "image", data: "1234".repeat(9000) });
    assert.equal(estimate(r), 8);
    assert.equal(estimate({role:"compactionSummary", summary:"12345678"}), 8);
    assert.equal(estimate({role:"system", content:"12345678"}), 2);
    assert.equal(estimate(user("１２３４")), 1);
  }
});
test("init preserves native estimators, unknown models and other model families", () => {
  const count = m => Math.ceil(m.content.length / 4);
  for (const id of ["qwen3.5", "qwen40", "noqwen4", "qwen3.80", undefined]) {
    assert.equal(initEstimator(count, { id }), count);
  }
  assert.equal(initEstimator(count, undefined), count);
  const native = m => m.content.length;
  assert.equal(initEstimator(native, {id:"qwen4"}), native);
});
test("same text at two different positions preserves the exact entry id",()=>{
  const a=result("approved"), b=result("approved");
  const e=event([a,b],[a]);
  assert.equal(makePlan(e).candidates[0].ref,"e0");
});
test("cloned or projected messages keep value lookup and missing references stay labelled",()=>{
  const a=result("first"),b={...result("second"),timestamp:11};
  const e=event([a,b],[structuredClone(b),result("only in projection")]);
  assert.deepEqual(makePlan(e).candidates.map(c=>c.ref),["e1","projected-message"]);
});
test("irrelevant earlier branch entries do not need serialization",()=>{
  const a={...result("unused"),timestamp:1,toJSON(){throw Error("unexpected serialization")}};
  const b={...result("current"),timestamp:2};
  for(const m of [b,structuredClone(b)])assert.equal(makePlan(event([a,b],[m])).candidates[0].ref,"e1");
});
test("stable ties and recent evidence keep chronological order",()=>{
  const e=event(Array.from({length:20},(_,i)=>result("line "+i)));
  assert.deepEqual(makePlan(e,"query").candidates.map(c=>c.ref),[0,1,2,3,4,17,18,19].map(i=>"e"+i));
});
test("last identical user request wins and retained order is stable",()=>{
  const e=event([user("A"),user("B"),user("A")]);
  assert.deepEqual(makePlan(e).pins.map(p=>[p.text,p.ref]),[["B","e1"],["A","e2"]]);
});
test("large Italian requests retain a constraint or correction in the middle",()=>{
  for (const s of italian.constraints) {
    const text=(italian.before + "\n").repeat(1500) + s + "\n" + (italian.after + "\n").repeat(1500);
    const pins=boundPins([{ref:"e3",text}]);
    assert.ok(pins.some(p=>p.excerpt&&p.text.includes(s)));
  }
});
test("recall prefers a phrase even when it occurs after numerous loose candidates",()=>{
  const e=event([...Array.from({length:50},()=>result("sole di marzo")),result("Sole Marzo")]);
  const r=recall(e.branchEntries,{query:"sole marzo"});
  assert.equal(r.total,1);assert.equal(r.match,"phrase");assert.equal(r.matches[0].id,"e50");
});
test("recall pages loose terms, counts the whole branch and excludes its own tool log",()=>{
  const a=event([...Array.from({length:13},()=>result("sole di marzo")),{...result("sole marzo"),toolName:"longfold_recall"}]);
  for(const [offset,n,next] of [[0,6,6],[6,6,12],[12,1,null],[19,0,null]]){
    const r=recall(a.branchEntries,{query:"sole marzo",offset});
    assert.equal(r.match,"all_terms");assert.equal(r.total,13);assert.equal(r.matches.length,n);assert.equal(r.nextOffset,next);
  }
});
test("repeated tool failures survive compaction but a user message starts a new turn",()=>{
  const messages=[];
  for(let i=0;i<3;i++){
    messages.push({role:"assistant",content:[{type:"toolCall",id:"x"+i,name:"check",arguments:{b:4,a:true}}]});
    messages.push({...result("Error: not found"),toolCallId:"x"+i,isError:true});
  }
  const b=event(messages).branchEntries;b.splice(3,0,{type:"compaction",summary:"checkpoint"});
  assert.equal(repeatedFailure(b,{toolName:"check",input:{a:true,b:4}}).count,3);
  assert.equal(repeatedFailure(b,{toolName:"check",input:{a:true,b:5}}),undefined);
  assert.equal(failureRun([...b,{type:"message",message:user("riparti")}]),undefined);
});
test("the bootstrap pass and compaction do not mutate a large branch",async()=>{
  const e=event([user("check project"),...Array.from({length:180},(_,i)=>result("test data "+i+"\n"+"word ".repeat(120))),user("verify data")]);
  const original=structuredClone(e);
  const x=bootstrapCheckpoint({entries:e.branchEntries.map(sourceEntry=>({sourceEntry,messages:[sourceEntry.message]}))});
  assert.ok(x.summary.includes("verify data"));
  const c=await compact(e);assert.equal(c.compaction.details.metrics.selectorRequests,0);
  assert.deepEqual(e,original);
});
test("home expansion keeps relative and absolute paths and uses platform separators",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"local-pi-test-"));
  try {
    const entries=[["~",homedir()],["~/a/b",join(homedir(),"a","b")],["~name/sub","~name/sub"],["a/b","a/b"],[dir,dir]];
    if(process.platform==="win32")entries.push(["~\\a\\b",join(homedir(),"a","b")]);
    for(const [input,expected] of entries){
      await writeFile(join(dir,"longfold.json"),JSON.stringify({typesafeApiKeyFile:input}));
      assert.equal(loadConfig(dir).typesafeApiKeyFile,expected);
    }
  }finally{await rm(dir,{recursive:true,force:true})}
});
