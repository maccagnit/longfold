import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { sdk, ai } from "./pi-sdk.mjs";

const previous = process.env.PI_CODING_AGENT_DIR;
const overview = [];
for (const mode of ["disabled", "once", "twice", "transient", "other", "success", "read"]) {
  const dir = await mkdtemp(join(tmpdir(), "pi-permanent-"));
  let session;
  try {
    process.env.PI_CODING_AGENT_DIR = dir;
    const message = "Permanent error. Resource not available.";
    const settings = { permanentErrors: [{tool: "fixture_preview", scope: ["revision"], message, maxFailures: mode === "once" ? 1 : 2}] };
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
      assert(requests <= 5, "unexpected retry");
      const finish = requests === 5;
      const response = { role: "assistant", content: finish ? [{ type: "text", text: "done" }] : [
        { type: "toolCall", id: "t" + requests, name: mode === "read" && requests === 3 ? "fixture_lookup" : tool,
          arguments: { revision: mode === "other" ? String(requests) : "07", change: "edit-" + requests } }],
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
        execute: async () => {
          calls++;
          if (mode === "success") return { content: [{ type: "text", text: message }], details: {} };
          throw new Error(mode === "transient" ? "Timeout" : message);
        } }, { name:"fixture_lookup", label:"Lookup",description:"Synthetic only.",
          parameters: { type:"object", properties:{revision:{type:"string"},change:{type:"string"}} },
          execute: async () => { reads++; return {content:[{type:"text",text:"data"}],details:{}}; } }] });
    session = created.session;
    assert.deepEqual(created.extensionsResult.errors, []);
    await session.bindExtensions({ mode: "json", onError: e => { throw Error(JSON.stringify(e)); } });
    await session.prompt("Preview the requested work.");
    const intercepted = JSON.stringify(manager.getBranch()).includes("Stopped retries after a configured permanent error.");
    overview.push({ mode, requests, calls, reads, intercepted, idle: session.isIdle });
    assert(session.isIdle);
    const expected = mode === "once" ? 1 : mode === "twice" || mode === "read" ? 2 : 4;
    assert.equal(requests, expected + (mode === "read" ? 2 : 1), mode);
    assert.equal(calls, expected, mode);
    assert.equal(reads, mode === "read" ? 1 : 0);
    assert.equal(intercepted, expected < 4, mode);
  } finally {
    session?.dispose();
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  }
}
console.log(JSON.stringify(overview));
