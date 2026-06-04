import type { ToolRef } from "./types.js";

/**
 * The separator used to build the flat, client-facing name for an activated tool.
 * e.g. server "filesystem" + tool "read_file" -> "filesystem__read_file".
 *
 * Routing never relies on parsing this string back apart (tool names can contain
 * "__"); the server keeps an explicit registry map instead. The separator only has
 * to be stable and unlikely to collide.
 */
export const NAME_SEP = "__";

/** Build the flat, client-facing name for an upstream tool. */
export function exposedName(ref: ToolRef): string {
  return `${ref.server}${NAME_SEP}${ref.tool}`;
}

/**
 * Parse a user-supplied tool reference.
 *
 * Accepted forms:
 *   - "server/tool"   -> { server, tool }
 *   - "server/*"      -> { server, tool: "*" }  (wildcard: all tools on a server)
 *   - "server__tool"  -> { server, tool }       (the exposed flat form)
 *
 * A bare "tool" with no server is rejected as ambiguous — callers should resolve
 * it against the catalog first.
 */
export function parseRef(input: string): ToolRef | { error: string } {
  const raw = input.trim();
  if (!raw) return { error: "empty tool reference" };

  const slash = raw.indexOf("/");
  if (slash !== -1) {
    const server = raw.slice(0, slash).trim();
    const tool = raw.slice(slash + 1).trim();
    if (!server || !tool) return { error: `malformed reference "${input}" (expected "server/tool")` };
    return { server, tool };
  }

  const sep = raw.indexOf(NAME_SEP);
  if (sep !== -1) {
    const server = raw.slice(0, sep).trim();
    const tool = raw.slice(sep + NAME_SEP.length).trim();
    if (!server || !tool) return { error: `malformed reference "${input}"` };
    return { server, tool };
  }

  return { error: `ambiguous reference "${input}" — use "server/tool"` };
}

/** True if a parsed ref targets every tool on its server. */
export function isWildcard(ref: ToolRef): boolean {
  return ref.tool === "*";
}
