import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const CONFIG_FILE = "longfold.json";
const expand = path => {
  if (path === "~") return homedir();
  if (path.startsWith("~/") || (process.platform === "win32" && path.startsWith("~\\"))) {
    return join(homedir(), path.slice(2));
  }
  return path;
};
// Only used after an explicit opt-in to hosted selection.
export const DEFAULT_KEY_FILE = "~/.config/jev/typesafe.key";
const DEFAULTS = Object.freeze({ jevEnabled: false, stripThinkingModels: [], typesafeApiKeyFile: expand(DEFAULT_KEY_FILE) });

const identifier = (s: unknown): s is string => typeof s === "string" &&
  /^[A-Za-z0-9._-]{1,255}$/.test(s) && !["__proto__", "constructor", "prototype"].includes(s);

// Missing means the old, all-model policy. An empty or invalid list opts out.
export function guardsEnabled(models, model) {
  if (models === undefined) return true;
  return Array.isArray(models) && typeof model?.provider === "string" && typeof model?.id === "string" &&
    models.includes(model.provider + "/" + model.id);
}

// Match literal messages or the adapter's specific, stable lookup errors.
export function readErrorRules(raw) {
  if (!Array.isArray(raw)) return [];
  const rules = [];
  for (const r of raw) {
    if (!r || !identifier(r.tool) || (r.maxFailures !== undefined && ![1, 2, 3].includes(r.maxFailures))) continue;
    const maxFailures = r.maxFailures ?? 2;
    if (r.mcpError !== undefined) {
      if (r.tool === "mcp" && r.scope === undefined && r.message === undefined &&
          ["tool_not_found", "server_not_found", "server_disabled"].includes(r.mcpError)) {
        rules.push({ tool: "mcp", mcpError: r.mcpError, maxFailures });
      }
      continue;
    }
    if (typeof r.message !== "string" || !r.message.trim() || r.message.length > 2048 ||
        !Array.isArray(r.scope) || !r.scope.length || r.scope.length > 16 || !r.scope.every(identifier) ||
        new Set(r.scope).size !== r.scope.length) continue;
    rules.push({ tool: r.tool, message: r.message, scope: r.scope.slice(), maxFailures });
  }
  return rules;
}

export function readParameterRules(value: unknown): { tool: string; field: string; mcpTool?: string }[] {
  if (!Array.isArray(value)) return [];
  const rules = [];
  const keys = new Set<string>();
  for (const item of value) {
    if (!item || !identifier(item.tool) || !identifier(item.field)) continue;
    if (item.mcpTool !== undefined && (item.tool !== "mcp" || !identifier(item.mcpTool))) continue;
    const k = item.tool + "/" + (item.mcpTool ?? "") + "/" + item.field;
    if (keys.has(k)) continue;
    keys.add(k);
    rules.push({ tool: item.tool, field: item.field, ...(item.mcpTool ? { mcpTool: item.mcpTool } : {}) });
  }
  return rules;
}

export function loadConfig(agentDir) {
  let raw;
  try {
    raw = JSON.parse(readFileSync(join(agentDir, CONFIG_FILE), "utf8"));
  } catch (error) {
    if (error?.code !== "ENOENT") return { ...DEFAULTS, error: `${CONFIG_FILE}: ${error.message}` };
  }
  return {
    jevEnabled: raw?.jevEnabled === true,
    ...(raw?.jevEnabled !== undefined && typeof raw.jevEnabled !== "boolean"
      ? { error: `${CONFIG_FILE}: jevEnabled must be a boolean` } : {}),
    ...(raw && Object.hasOwn(raw, "guardModels") ? {
      guardModels: Array.isArray(raw.guardModels) ? raw.guardModels.filter(p => typeof p === "string") : [],
    } : {}),
    ...(Array.isArray(raw?.parameterGuard) ? { parameterGuard: readParameterRules(raw.parameterGuard) } : {}),
    ...(Array.isArray(raw?.permanentErrors) ? { permanentErrors: readErrorRules(raw.permanentErrors) } : {}),
    ...(Array.isArray(raw?.staticReadTools) ? { staticReadTools: [...new Set(raw.staticReadTools.filter(identifier))] } : {}),
    stripThinkingModels: Array.isArray(raw?.stripThinkingModels) ? raw.stripThinkingModels.filter(p => typeof p === "string") : [],
    typesafeApiKeyFile: typeof raw?.typesafeApiKeyFile === "string" ? expand(raw.typesafeApiKeyFile) : DEFAULTS.typesafeApiKeyFile,
  };
}

// The environment wins; the key file is read on demand so a rotated key needs no reload.
export function resolveKey(config, env = process.env) {
  if (config.jevEnabled !== true) return { key: undefined, source: "disabled" };
  if (env.TYPESAFE_API_KEY) return { key: env.TYPESAFE_API_KEY, source: "env" };
  if (!config.typesafeApiKeyFile) return { key: undefined, source: "none" };
  try {
    const key = readFileSync(config.typesafeApiKeyFile, "utf8").trim();
    return { key: key || undefined, source: key ? "file" : "file_empty" };
  } catch (error) {
    // An absent default file just means "no key"; an explicitly configured one is reported.
    if (error?.code === "ENOENT" && config.typesafeApiKeyFile === DEFAULTS.typesafeApiKeyFile) return { key: undefined, source: "none" };
    return { key: undefined, source: "file_unreadable" };
  }
}

// Patterns are "provider/model-id"; "*" matches any run of characters.
export function modelMatches(patterns, model) {
  if (!model) return false;
  const name = `${model.provider}/${model.id}`;
  return patterns.some(p => new RegExp(`^${p.split("*").map(s => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`).test(name));
}
