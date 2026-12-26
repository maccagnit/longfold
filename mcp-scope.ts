// pi-mcp-adapter exposes reads, state changes and live polling under one name.
// Recognize only unambiguous calls. A mixed request must never inherit a read policy.
const name = value => typeof value === "string" && value.trim().length > 0;
export function mcpTarget(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return;
  const keys = Object.keys(input);
  const server = Object.hasOwn(input, "server") ? input.server : null;
  if (Object.hasOwn(input, "server") && !name(server)) return;
  if (keys.includes("describe") && name(input.describe) && keys.every(k => k === "describe" || k === "server"))
    return { mode: "describe", name: input.describe, server };
  if (keys.length === 1 && keys[0] === "instructions" && name(input.instructions))
    return { mode: "instructions", name: input.instructions, server: null };
  if (keys.includes("tool") && name(input.tool) && keys.every(k => ["tool", "server", "args", "extract"].includes(k)))
    return { mode: "call", name: input.tool, server };
}
