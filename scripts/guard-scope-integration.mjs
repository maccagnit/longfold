// The same Pi session moves between two guarded models and a control model.
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { sdk, ai } from "./pi-sdk.mjs";

const previous = process.env.PI_CODING_AGENT_DIR;
const dir = await mkdtemp(join(tmpdir(), "pi-guard-scope-"));
const provider = "fixture";
const config = {
  guardModels: ["fixture/first", "fixture/second"],
  staticReadTools: ["mcp"],
  permanentErrors: [{ tool: "mcp", mcpError: "tool_not_found" }],
  parameterGuard: [{ tool: "mcp", field: "tool" }, { tool: "mcp", mcpTool: "lookup", field: "reference" }],
};
const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
let session;
try {
  process.env.PI_CODING_AGENT_DIR = dir;
  await writeFile(join(dir, "pi-jev-compact.json"), JSON.stringify(config));
  const runtime = await sdk.ModelRuntime.create({ authPath: join(dir, "auth.json"), modelsPath: null,
    modelsStorePath: join(dir, "models.json"), refreshOnCreate: false });
  runtime.registerProvider(provider, { api: "openai-completions", baseUrl: "http://127.0.0.1:1", apiKey: "fixture",
    models: ["first", "second", "control"].map(id => ({
      id, name: id, reasoning: false, input: ["text"], contextWindow: 98304, maxTokens: 2048, cost: usage.cost,
    })) });
  const settings = sdk.SettingsManager.inMemory({ compaction: { enabled: false } });
  const loader = new sdk.DefaultResourceLoader({ cwd: dir, agentDir: dir, settingsManager: settings,
    additionalExtensionPaths: [resolve("loop-guard.ts"), resolve("index.ts")], noExtensions: true, noSkills: true,
    noPromptTemplates: true, noThemes: true, noContextFiles: true });
  await loader.reload();
  const manager = sdk.SessionManager.create(dir, dir);
  let sequence = [], calls = [], request = 0, serial = 0;
  runtime.streamSimple = model => {
    assert(request <= sequence.length, "Unexpected model request");
    const args = sequence[request++];
    const response = { role: "assistant", content: args
      ? [{ type: "toolCall", id: "c" + ++serial, name: "mcp", arguments: args }]
      : [{ type: "text", text: "done" }], provider, model: model.id, api: "openai-completions",
      stopReason: args ? "toolUse" : "stop", usage, timestamp: Date.now() };
    const stream = ai.createAssistantMessageEventStream();
    queueMicrotask(() => { stream.push({ type: "done", reason: response.stopReason, message: response }); stream.end(response); });
    return stream;
  };
  const created = await sdk.createAgentSession({ cwd: dir, agentDir: dir, modelRuntime: runtime,
    model: runtime.getModel(provider, "first"), sessionManager: manager, settingsManager: settings,
    resourceLoader: loader, noTools: "builtin", customTools: [{
      name: "mcp", label: "Fixture", description: "Local synthetic gateway",
      parameters: { type: "object", properties: { tool: { type: "string" }, describe: { type: "string" },
        args: { type: "object", additionalProperties: true } } },
      execute: async (_id, args) => {
        calls.push(args);
        const details = args.describe ? { mode: "describe" } :
          args.tool === "missing" ? { mode: "call", requestedTool: "missing", error: "tool_not_found" } : { mode: "call" };
        return { content: [{ type: "text", text: "unchanged" }], details };
      },
    }] });
  session = created.session;
  assert.deepEqual(created.extensionsResult.errors, []);
  const notices = [];
  await session.bindExtensions({ mode: "json", uiContext: { notify: text => notices.push(text) },
    onError: e => { throw Error(JSON.stringify(e)); } });
  const overview = [];
  const repeat = (n, tool) => Array.from({ length: n }, () => ({ ...tool }));
  for (const id of ["first", "control", "second"]) {
    await session.setModel(runtime.getModel(provider, id));
    await session.prompt("/jev-compact status");
    const guarded = id !== "control";
    const status = JSON.parse(notices.at(-1));
    assert.deepEqual(status.guards, { modelAllowed: guarded, staticReadTools: 1, permanentErrors: 1, parameterGuard: 2 });
    const invalid = { tool: "lookup", args: { reference: "ref\n</parameter>" } };
    const valid = { tool: "lookup", args: { reference: "ref" } };
    for (const [label, input, allowed] of [
      ["schema", repeat(4, { describe: "lookup" }), 3],
      ["poll", repeat(5, { tool: "status" }), 5],
      ["missing", [1, 2, 3].map(n => ({ tool: "missing", args: { n } })), 2],
      ["correct", [invalid, valid], 1],
      ["repeat", [invalid, invalid], 0],
      ["outer", [{ tool: "lookup\n</parameter" }, valid], 1],
    ]) {
      sequence = input;
      calls = [];
      request = 0;
      await session.prompt(label);
      assert(session.isIdle);
      assert.equal(calls.length, guarded ? allowed : input.length, id + "/" + label);
      if (guarded && (label === "correct" || label === "outer")) assert.deepEqual(calls, [valid]);
      overview.push({ id, label, calls: calls.length });
    }
  }
  console.log(JSON.stringify(overview));
} finally {
  session?.dispose();
  if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = previous;
  await rm(dir, { recursive: true, force: true });
}
