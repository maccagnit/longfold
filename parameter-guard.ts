// Optional validation only for exact tool + top-level, single-line field pairs.
// Never edit arguments or include a supplied value in a warning.
function hasSuffix(input, field) {
  if (!input || typeof input !== "object" || Array.isArray(input) || !Object.hasOwn(input, field)) return false;
  const text = input[field];
  return typeof text === "string" && /\r?\n[ \t]*<\/parameter>?[ \t\r\n]*$/.test(text);
}
export function checkToolParameter(branch, event, rules: { tool: string; field: string }[] = []) {
  if (!rules.length || event.parentToolCallId) return;
  const rule = rules.find(r => event.toolName === r.tool && hasSuffix(event.input, r.field));
  if (!rule) return;
  const reason = "Invalid argument " + rule.field + ". A closing parameter tag leaked into this field. No call was sent. Rebuild the field from the user request without markup or line breaks and retry once.";
  const start = branch.findLastIndex(e => e.type === "message" && e.message?.role === "user");
  const invalid = new Set<string>();
  let warned = false;
  if (start >= 0) for (let i = start + 1; i < branch.length; i++) {
    const entry = branch[i];
    if (entry.type !== "message") continue;
    const m = entry.message;
    if (m?.role === "assistant" && Array.isArray(m.content)) {
      for (const c of m.content) {
        if (c.type === "toolCall" && c.id && !c.parentToolCallId &&
            c.name === rule.tool && hasSuffix(c.arguments, rule.field)) invalid.add(c.id);
      }
    }
    if (m?.role !== "toolResult" || m.parentToolCallId || m.toolName !== rule.tool) continue;
    if (!m.isError) { invalid.clear(); warned = false; continue; }
    if (!invalid.has(m.toolCallId)) continue;
    const text = typeof m.content === "string" ? m.content :
      Array.isArray(m.content) && m.content.length === 1 && m.content[0]?.type === "text"
        ? m.content[0].text : undefined;
    if (text === reason) warned = true;
  }
  if (warned) return { block: true, terminate: true, reason: "Stopped repeated markup in a configured argument. Neither invalid request was sent. Check the original value before starting another turn." };
  return { block: true, reason };
}
