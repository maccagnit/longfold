import { createHash } from "node:crypto";
import { callKey } from "./loop.ts";
import { mcpTarget } from "./mcp-scope.ts";

// Explicitly opt in only deterministic, read-only tools. Unlike an error,
// identical successful results are perfectly normal for watchers or polling.
export function repeatedStaticRead(branch, event, tools = []) {
  if (event.parentToolCallId || !Array.isArray(tools) || !tools.includes(event.toolName)) return false;
  const gateway = event.toolName === "mcp";
  const mode = gateway ? mcpTarget(event.input)?.mode : undefined;
  if (gateway && mode !== "describe" && mode !== "instructions") return false;
  if (event.toolName === "longfold_recall") {
    // Search results change as the conversation grows. Only a fixed entry is static.
    const input = event.input;
    if (typeof input?.id !== "string" || !input.id.trim() ||
        Object.keys(input).some(k => k !== "id" && k !== "offset")) return false;
  }
  const target = callKey(event.toolName, event.input);
  const completed = new Set();
  const pending = new Set();
  let hash;
  for (let i = branch.length - 1; i >= 0; i--) {
    const e = branch[i];
    if (e.type !== "message") continue;
    const m = e.message;
    if (m.role === "user") break;
    if (m.role === "toolResult") {
      if (completed.size >= 3 || !m.toolCallId || completed.has(m.toolCallId) ||
          m.toolName !== event.toolName || m.isError || m.parentToolCallId) return false;
      if (gateway && (m.details?.mode !== mode || m.details.error !== undefined)) return false;
      const text = typeof m.content === "string" ||
        (Array.isArray(m.content) && m.content.length && m.content.every(c => c.type === "text"));
      if (!text) return false;
      // Hash both the complete text and structured details. Do not retain tool output.
      let digest;
      try {
        digest = createHash("sha256").update(JSON.stringify([m.content, m.details])).digest("hex");
      } catch {
        return false;
      }
      if (hash !== undefined && digest !== hash) return false;
      hash = digest;
      pending.add(m.toolCallId);
      completed.add(m.toolCallId);
    } else if (m.role === "assistant" && Array.isArray(m.content)) {
      for (const c of m.content) {
        if (c.type !== "toolCall" || !pending.has(c.id)) continue;
        if (callKey(c.name, c.arguments) !== target) return false;
        pending.delete(c.id);
      }
    }
    if (completed.size === 3 && !pending.size) return true;
  }
  return false;
}
