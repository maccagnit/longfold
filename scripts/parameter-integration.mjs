import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { sdk, ai } from "./pi-sdk.mjs";

const previous = process.env.PI_CODING_AGENT_DIR;
const overview = [];
for (const mode of ["disabled", "clean", "different", "retry", "repeat", "anotherField"]) {
  const dir = await mkdtemp(join(tmpdir(), "pi-parameter-"));
  let session;
  try {
    process.env.PI_CODING_AGENT_DIR = dir;
    const settings = { parameterGuard: [{tool: "fixture_preview",field:"revision"}] };
    const seen=[];
    if (mode !== "disabled") await writeFile(join(dir, "pi-jev-compact.json"), JSON.stringify(settings));
    const runtime = await sdk.ModelRuntime.create({ authPath: join(dir, "auth.json"), modelsPath: null,
      modelsStorePath: join(dir, "models.json"), refreshOnCreate: false });
    const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
    const tool = "fixture_preview";
    const name = "agent-test";
    runtime.registerProvider(name, { api: "openai-completions", baseUrl: "http://127.0.0.1:1", apiKey: "fixture",
      models: [{ id: "local", name, reasoning: false, input: ["text"], contextWindow: 98304,
        maxTokens: 2048, cost: usage.cost }] });
    let requests = 0, calls = 0, reads = 0;
    runtime.streamSimple = () => {
      requests++;
      assert(requests <= 3,"unexpected retry");
      const finish = requests === (mode === "retry" || mode === "repeat" ? 3 : 2);
      const hasMarker=mode!=="clean" && mode!=="anotherField" && !(mode==="retry" && requests===2);
      const revision=hasMarker ? "07\n</parameter" : "07";
      const response = { role: "assistant", content: finish ? [{ type: "text", text: "done" }] : [
        { type: "toolCall", id: "t" + requests, name:mode==="different"?"fixture_lookup":tool,
          arguments:{revision,change:mode==="anotherField"?"07\n</parameter":"x"} }],
        provider: name, model: "local", api: "openai-completions", stopReason: finish ? "stop" : "toolUse",
        usage, timestamp: Date.now() };
      const stream = ai.createAssistantMessageEventStream();
      queueMicrotask(() => { stream.push({ type: "done", reason: response.stopReason, message: response }); stream.end(response); });
      return stream;
    };
    const manager = sdk.SessionManager.create(dir, dir);
    const preferences = sdk.SettingsManager.inMemory({ compaction: { enabled: false } });
    const loader = new sdk.DefaultResourceLoader({ cwd: dir, agentDir: dir, settingsManager: preferences,
      additionalExtensionPaths: [resolve("loop-guard.ts")], noExtensions: true, noSkills: true,
      noPromptTemplates: true, noThemes: true, noContextFiles: true });
    await loader.reload();
    const created = await sdk.createAgentSession({ cwd: dir, agentDir: dir, modelRuntime: runtime,
      model: runtime.getModel(name, "local"), sessionManager: manager, settingsManager: preferences,
      resourceLoader: loader, noTools: "builtin", customTools: [{ name: tool, label: tool, description: "Synthetic only.",
        parameters: { type: "object", properties: { revision: { type: "string" }, change: { type: "string" } }, required: ["revision", "change"] },
        execute: async (_id,args) => {
          calls++;
          seen.push(args.revision);
          return { content: [{type:"text",text:"success"}], details:{} };
        } }, { name:"fixture_lookup", label:"Lookup",description:"Synthetic only.",
          parameters: { type:"object", properties:{revision:{type:"string"},change:{type:"string"}} },
          execute: async () => { reads++; return {content:[{type:"text",text:"data"}],details:{}}; } }] });
    session = created.session;
    assert.deepEqual(created.extensionsResult.errors, []);
    await session.bindExtensions({ mode: "json", onError: e => { throw Error(JSON.stringify(e)); } });
    await session.prompt("Preview the requested work.");
    const errors = manager.getBranch().filter(x=>x.type==="message"&&x.message.role==="toolResult"&&x.message.isError)
      .map(x=>x.message.content[0]?.text);
    overview.push({mode,requests,calls,reads,errors,seen});
    assert(session.isIdle);
    assert.equal(calls,mode==="different"||mode==="repeat"?0:1,mode);
    assert.equal(reads,mode==="different"?1:0,mode);
    if(mode==="retry")assert.deepEqual(seen,["07"]);
    if(mode==="disabled")assert.deepEqual(seen,["07\n</parameter"]);
    if(mode==="repeat")assert(errors.at(-1)?.startsWith("Stopped repeated markup"),JSON.stringify(errors));
    assert.equal(requests,mode==="retry"?3:2,mode);
    assert.equal(errors.length,mode==="repeat"?2:mode==="retry"?1:0,mode);
  } finally {
    session?.dispose();
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  }
}
console.log(JSON.stringify(overview));
