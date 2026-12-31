import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
export const piRoot = process.env.PI_PACKAGE_DIR || join(execFileSync('npm', ['root', '-g'], {encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim(), '@earendil-works/pi-coding-agent');
// Tests never see this machine's longfold.json or ~/.config/jev/typesafe.key: a key would make
// them call the hosted selector. HOME moves only after npm has located Pi (npm's prefix may come from ~/.npmrc).
const agentDir = mkdtempSync(join(tmpdir(), 'longfold-agent-'));
process.env.PI_CODING_AGENT_DIR = agentDir;
process.env.HOME = agentDir;
if (process.platform === 'win32') process.env.USERPROFILE = agentDir;
delete process.env.TYPESAFE_API_KEY;
process.on('exit', () => rmSync(agentDir, { recursive: true, force: true }));
export const sdk = await import(pathToFileURL(join(piRoot, 'dist/index.js')).href);
// A global Pi may nest pi-ai. Managed installs place both packages side by side.
const nested = join(piRoot, 'node_modules/@earendil-works/pi-ai/dist/index.js');
export const ai = await import(pathToFileURL(existsSync(nested) ? nested : join(piRoot, '../pi-ai/dist/index.js')).href);
