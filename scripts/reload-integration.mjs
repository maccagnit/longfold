// Regression: exercise hot reload in ONE Node process, including legacy ESM.
import assert from 'node:assert/strict';
import { cp, mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { sdk } from './pi-sdk.mjs';
const dir = await mkdtemp(join(tmpdir(), 'longfold-hot-reload-'));
let session;
const key = process.env.TYPESAFE_API_KEY;
const agentDir = process.env.PI_CODING_AGENT_DIR;
const originalFetch = globalThis.fetch;
process.env.PI_CODING_AGENT_DIR = dir;
process.env.TYPESAFE_API_KEY = 'synthetic';
let selectorCalls = 0;
globalThis.fetch = async (_, options) => {
  selectorCalls++;
  assert.equal(options.headers.Authorization, 'Bearer synthetic');
  const { questions } = JSON.parse(options.body);
  const answer = { type: 'choice', choice: 'KEEP', confidence: 1, probabilities: { KEEP: 1, SUMMARIZE: 0, ARCHIVE: 0, UNCERTAIN: 0 } };
  return { ok: true, json: async () => ({ answers: Object.fromEntries(Object.keys(questions).map(k => [k, answer])) }) };
};
try {
  const extensionDir = join(dir, 'extension'); await mkdir(extensionDir);
  await cp(resolve('languages'), join(extensionDir, 'languages'), { recursive: true });
  await cp(resolve('mcp-scope.ts'), join(extensionDir, 'mcp-scope.ts'));
  const sources = Object.fromEntries(await Promise.all(['index', 'init', 'compact', 'selector', 'config'].map(async name =>
    [name, await readFile(resolve(`${name}.ts`), 'utf8')])));
  const staleError = 'Init cannot reach the 45% target safely (fallback_exceeds_budget). Current session unchanged.';
  const legacy = text => text.replaceAll('./init.ts', './init.mjs').replaceAll('./compact.ts', './compact.mjs').replaceAll('./selector.ts', './selector.mjs');
  const version = JSON.parse(await readFile(resolve('package.json'), 'utf8')).version;
  await writeFile(join(extensionDir, 'index.ts'), legacy(sources.index));
  await writeFile(join(extensionDir, 'config.ts'), sources.config);
  for (const name of ['compact', 'selector']) await writeFile(join(extensionDir, `${name}.mjs`), legacy(sources[name]));
  await writeFile(join(extensionDir, 'init.mjs'), `export async function prepareInit(){throw new Error(${JSON.stringify(staleError)})}`);
  const settings = sdk.SettingsManager.inMemory({ compaction: { enabled: true, reserveTokens: 16384, keepRecentTokens: 0 } });
  const runtime = await sdk.ModelRuntime.create({ authPath: join(dir, 'auth.json'), modelsPath: null,
    modelsStorePath: join(dir, 'models-store.json'), refreshOnCreate: false });
  runtime.registerProvider('test', { api: 'openai-completions', baseUrl: 'http://127.0.0.1:1', apiKey: 'synthetic',
    models: [{ id: 'fixture', name: 'fixture', reasoning: false, input: ['text'], contextWindow: 65536,
      maxTokens: 4096, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] });
  runtime.streamSimple = () => { throw Error('No API calls allowed in reload test'); };
  const loader = new sdk.DefaultResourceLoader({ cwd: dir, agentDir: dir, settingsManager: settings,
    additionalExtensionPaths: [join(extensionDir, 'index.ts')], noExtensions: true, noSkills: true,
    noPromptTemplates: true, noThemes: true, noContextFiles: true, systemPrompt: 'Reload fixture.' });
  await loader.reload();
  const created = await sdk.createAgentSession({ cwd: dir, agentDir: dir, modelRuntime: runtime, model: runtime.getModel('test', 'fixture'),
    sessionManager: sdk.SessionManager.create(dir, dir), settingsManager: settings, resourceLoader: loader });
  session = created.session; assert.deepEqual(created.extensionsResult.errors, []);
  const notifications = [];
  await session.bindExtensions({ mode: 'json', uiContext: { notify: text => notifications.push(text) },
    onError: e => { throw Error(JSON.stringify(e)); }, commandContextActions: { waitForIdle: () => session.waitForIdle() } });
  const init = async () => { await session.prompt('/longfold init'); return notifications.at(-1); };
  assert((await init()).includes(staleError));
  await writeFile(join(extensionDir, 'init.mjs'), legacy(sources.init));
  await session.reload();
  assert((await init()).includes(staleError), 'Native ESM remains cached despite a real Pi reload');
  // Migrate the same running process to the fixed, reloadable dependency graph.
  for (const [name, text] of Object.entries(sources)) await writeFile(join(extensionDir, `${name}.ts`), text);
  await session.reload();
  const repaired = await init();
  assert(repaired.includes(`v${version}`) && repaired.includes('already below target'), repaired);
  // Later edits must also reload: init, ordinary compactor and transitive selector.
  await writeFile(join(extensionDir, 'init.ts'), sources.init.replace('contextWindow * 0.45', 'contextWindow * 0.44'));
  await writeFile(join(extensionDir, 'compact.ts'), sources.compact.replace('longfold/v1', 'reload-marker'));
  await writeFile(join(extensionDir, 'selector.ts'), sources.selector.replace('status: "disabled"', 'status: "reloaded-selector"'));
  await session.reload();
  assert((await init()).includes('/ 28835 tokens'), notifications.at(-1));
  const compactBatch = async callId => {
    const manager = session.sessionManager;
    manager.appendMessage({ role: 'user', content: 'Keep RELOAD_SENTINEL.', timestamp: Date.now() });
    manager.appendMessage({ role: 'assistant', content: [{ type: 'toolCall', id: callId, name: 'read', arguments: { path: '/fixture/output' } }],
      api: 'openai-completions', provider: 'test', model: 'fixture', stopReason: 'toolUse', timestamp: Date.now(),
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } });
    manager.appendMessage({ role: 'toolResult', toolCallId: callId, toolName: 'read', content: [{ type: 'text', text: 'tool output\n'.repeat(1500) }], isError: false, timestamp: Date.now() });
    manager.appendMessage({ role: 'user', content: 'Continue the task.', timestamp: Date.now() });
    session.refreshContext();
    return session.compact();
  };
  const result = await compactBatch('reload');
  assert.equal(result.details.engine, 'reload-marker');
  assert.equal(result.details.metrics.selector, 'reloaded-selector');
  assert(result.summary.includes('RELOAD_SENTINEL'));
  const status = async () => { await session.prompt('/longfold status'); return JSON.parse(notifications.at(-1)); };
  const initial = await status();
  assert.equal(initial.version, version);
  assert.equal(initial.jevEnabled, false);
  assert.equal(initial.selectorKey, 'disabled');
  assert.equal(selectorCalls, 0);
  // Reload the real selector and toggle the flag without removing the environment key.
  await writeFile(join(extensionDir, 'selector.ts'), sources.selector);
  for (const jevEnabled of [true, false]) {
    await writeFile(join(dir, 'longfold.json'), JSON.stringify({ jevEnabled }));
    await session.reload();
    const current = await status();
    assert.equal(current.jevEnabled, jevEnabled);
    assert.equal(current.selectorKey, jevEnabled ? 'env' : 'disabled');
    const { metrics } = (await compactBatch(jevEnabled ? 'opt-in' : 'opt-out')).details;
    assert.equal(metrics.selector, jevEnabled ? 'ok' : 'disabled');
    assert.equal(metrics.selectorRequests, jevEnabled ? 1 : 0);
    assert.equal(selectorCalls, 1);
  }
  console.log(JSON.stringify({ node: process.version, sameProcess: true, legacyReloadFailureReproduced: true,
    migrationWithoutRestart: true, initReloads: true, compactReloads: true, transitiveSelectorReloads: true,
    visibleVersion: version, mockSelectorCalls: selectorCalls, apiCalls: 0 }, null, 2));
} finally {
  session?.dispose();
  globalThis.fetch = originalFetch;
  if (agentDir === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = agentDir;
  if (key === undefined) delete process.env.TYPESAFE_API_KEY; else process.env.TYPESAFE_API_KEY = key;
  await rm(dir, { recursive: true, force: true });
}
