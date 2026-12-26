import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// Optional per-machine settings in <Pi agent dir>/pi-jev-compact.json. A missing file means defaults.
export const CONFIG_FILE = "pi-jev-compact.json";
const expand = path => {
  if (path === "~") return homedir();
  if (path.startsWith("~/") || (process.platform === "win32" && path.startsWith("~\\"))) {
    return join(homedir(), path.slice(2));
  }
  return path;
};
// Conventional key location, so a new machine needs only this file (chmod 600) and no config.
export const DEFAULT_KEY_FILE = "~/.config/jev/typesafe.key";
const DEFAULTS = Object.freeze({ stripThinkingModels: [], typesafeApiKeyFile: expand(DEFAULT_KEY_FILE) });

// Match only explicitly configured, stable error messages on named tools.
// Never guess from "error", localized keywords, status codes, or regular expressions.
export function readErrorRules(raw) {
  if (!Array.isArray(raw)) return [];
  const literal = s => typeof s === "string" && /^[A-Za-z0-9._-]{1,255}$/.test(s);
  const fields = s => literal(s) && !["__proto__", "prototype", "constructor"].includes(s);
  const valid = raw.filter(r => r && typeof r === "object" && literal(r.tool) &&
    typeof r.message === "string" && r.message.trim().length > 0 && r.message.length <= 2048 &&
    Array.isArray(r.scope) && r.scope.length > 0 && r.scope.length <= 16 && r.scope.every(fields) &&
    new Set(r.scope).size === r.scope.length && (r.maxFailures === undefined || [1, 2, 3].includes(r.maxFailures)));
  return valid.map(r => ({ tool: r.tool, message: r.message, scope: r.scope.slice(), maxFailures: r.maxFailures ?? 2 }));
}

const identifier = (s: unknown): s is string => typeof s === "string" &&
  /^[A-Za-z0-9._-]{1,255}$/.test(s) && !["__proto__", "constructor", "prototype"].includes(s);
export function readParameterRules(value: unknown): { tool: string; field: string }[] {
  if (!Array.isArray(value)) return [];
  const rules = [];
  const keys = new Set<string>();
  for (const item of value) {
    if (!item || !identifier(item.tool) || !identifier(item.field)) continue;
    const k = item.tool + "/" + item.field;
    if (keys.has(k)) continue;
    keys.add(k);
    rules.push({ tool: item.tool, field: item.field });
  }
  return rules;
}

export function loadConfig(agentDir) {
  let raw;
  try { raw = JSON.parse(readFileSync(join(agentDir, CONFIG_FILE), "utf8")); }
  catch (error) {
    // A broken file must not disable Pi: report it and keep defaults.
    return error?.code === "ENOENT" ? { ...DEFAULTS } : { ...DEFAULTS, error: `${CONFIG_FILE}: ${error.message}` };
  }
  return {
    ...(Array.isArray(raw?.parameterGuard) ? { parameterGuard: readParameterRules(raw.parameterGuard) } : {}),
    ...(Array.isArray(raw?.permanentErrors) ? { permanentErrors: readErrorRules(raw.permanentErrors) } : {}),
    ...(Array.isArray(raw?.staticReadTools) ? { staticReadTools: [...new Set(raw.staticReadTools.filter(
      name => typeof name === "string" && /^[A-Za-z0-9._-]{1,255}$/.test(name),
    ))] } : {}),
    stripThinkingModels: Array.isArray(raw?.stripThinkingModels) ? raw.stripThinkingModels.filter(p => typeof p === "string") : [],
    typesafeApiKeyFile: typeof raw?.typesafeApiKeyFile === "string" ? expand(raw.typesafeApiKeyFile) : DEFAULTS.typesafeApiKeyFile,
  };
}

// The environment wins; the key file is read on demand so a rotated key needs no reload.
export function resolveKey(config, env = process.env) {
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
