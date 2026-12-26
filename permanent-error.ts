import { callKey } from "./loop.ts";

function scopeKey(args, fields) {
  if (!args || typeof args !== "object" || Array.isArray(args)) return;
  if (!fields.every(key => Object.hasOwn(args, key) && args[key] !== undefined)) return;
  try {
    return callKey("scope", fields.map(key => args[key]));
  } catch {
    return;
  }
}

// Match only top-level tool calls and results in the current user turn.
// An unrelated tool cannot clear the budget. A success, a different error,
// or a change of scope on this tool starts a new run.
export function repeatedPermanentError(branch, event, rules = []) {
  if (event.parentToolCallId || !rules.length) return;
  const applicable = rules.filter(rule => rule.tool === event.toolName);
  if (!applicable.length) return;
  const start = branch.findLastIndex(e => e.type === "message" && e.message?.role === "user");
  if (start < 0) return;
  const calls = new Map(), seen = new Set(), outcomes = [];
  for (let i = start + 1; i < branch.length; i++) {
    const entry = branch[i];
    if (entry.type !== "message") continue;
    const m = entry.message;
    if (m?.role === "assistant" && Array.isArray(m.content)) {
      for (const c of m.content) {
        if (c.type !== "toolCall") continue;
        if (!c.id || calls.has(c.id)) return;
        calls.set(c.id, c);
      }
    }
    if (m?.role !== "toolResult") continue;
    const call = calls.get(m.toolCallId);
    if (m.toolName !== event.toolName && call?.name !== event.toolName) continue;
    if (m.parentToolCallId || call?.parentToolCallId || !call || call.name !== m.toolName || seen.has(m.toolCallId)) return;
    seen.add(m.toolCallId);
    const text = typeof m.content === "string" ? m.content :
      Array.isArray(m.content) && m.content.length === 1 && m.content[0]?.type === "text"
        ? m.content[0].text : undefined;
    outcomes.push({ args: call.arguments, error: m.isError === true, text, details: m.details });
  }
  for (const rule of applicable) {
    if (outcomes.length < rule.maxFailures) continue;
    const target = scopeKey(event.input, rule.scope);
    if (target === undefined) continue;
    const last = outcomes.slice(-rule.maxFailures);
    if (!last.every(r => r.error && r.text === rule.message && scopeKey(r.args, rule.scope) === target)) continue;
    try {
      if (new Set(last.map(r => callKey("result", r.details ?? null))).size !== 1) continue;
    } catch {
      continue;
    }
    return { count: rule.maxFailures };
  }
}
