import type { ServerCatalog, UpstreamTool } from "./types.js";
import { estimateJsonTokens, formatTokens } from "./tokens.js";

export interface AuditRow {
  server: string;
  tools: number;
  tokens: number;
}

export interface AuditResult {
  rows: AuditRow[];
  /** Tokens the upstream tool schemas would inject into context if all listed eagerly. */
  fullTotal: number;
  /** Tokens mcp-lean's fixed facade injects instead. */
  leanTotal: number;
  /** Percent of tool-schema tokens saved at startup. */
  savedPct: number;
}

/** What one upstream tool contributes to a model's tools list, serialized. */
function toolTokens(t: UpstreamTool): number {
  return estimateJsonTokens({
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema,
    ...(t.outputSchema ? { outputSchema: t.outputSchema } : {}),
  });
}

/**
 * A representative serialization of mcp-lean's facade tools, used to estimate the
 * fixed cost the proxy injects. Kept deliberately close to the real definitions in
 * server.ts so the audit number is honest.
 */
const FACADE_REPRESENTATION = [
  {
    name: "search_tools",
    description:
      "Search across all tools from connected MCP servers by keyword. Returns one-line matches; full schemas are not loaded until you call load_tools.",
    inputSchema: { type: "object", properties: { query: { type: "string" }, limit: { type: "integer" } }, required: ["query"] },
  },
  {
    name: "list_tools",
    description: "List names and one-line descriptions of all available upstream tools, optionally filtered to one server.",
    inputSchema: { type: "object", properties: { server: { type: "string" } } },
  },
  {
    name: "load_tools",
    description: 'Activate upstream tools by name ("server/tool"); they then appear as first-class callable tools.',
    inputSchema: { type: "object", properties: { tools: { type: "array", items: { type: "string" } } }, required: ["tools"] },
  },
  {
    name: "unload_tools",
    description: "Deactivate previously loaded tools to reclaim context window.",
    inputSchema: { type: "object", properties: { tools: { type: "array", items: { type: "string" } } } },
  },
  {
    name: "describe_tool",
    description: "Show the full JSON schema of a single upstream tool without activating it.",
    inputSchema: { type: "object", properties: { tool: { type: "string" } }, required: ["tool"] },
  },
];

/** Tokens injected by the fixed mcp-lean facade. */
export function leanFacadeTokens(): number {
  return estimateJsonTokens(FACADE_REPRESENTATION);
}

/** Compute the audit numbers from a set of catalogs. Pure and testable. */
export function auditCatalogs(catalogs: Map<string, ServerCatalog>): AuditResult {
  const rows: AuditRow[] = [];
  let fullTotal = 0;
  for (const [server, cat] of catalogs) {
    const tokens = cat.tools.reduce((sum, t) => sum + toolTokens(t), 0);
    rows.push({ server, tools: cat.tools.length, tokens });
    fullTotal += tokens;
  }
  rows.sort((a, b) => b.tokens - a.tokens);
  const leanTotal = leanFacadeTokens();
  const savedPct = fullTotal > 0 ? Math.round((1 - leanTotal / fullTotal) * 100) : 0;
  return { rows, fullTotal, leanTotal, savedPct };
}

function pad(s: string, width: number): string {
  return s.length >= width ? s : s + " ".repeat(width - s.length);
}

function padStart(s: string, width: number): string {
  return s.length >= width ? s : " ".repeat(width - s.length) + s;
}

/** Render an audit result as an aligned text table. */
export function formatAuditReport(result: AuditResult): string {
  const { rows, fullTotal, leanTotal, savedPct } = result;
  const nameW = Math.max(12, ...rows.map((r) => r.server.length));
  const header = `${pad("SERVER", nameW)}  ${padStart("TOOLS", 6)}  ${padStart("~TOKENS", 9)}`;
  const sep = "-".repeat(header.length);
  const body = rows
    .map((r) => `${pad(r.server, nameW)}  ${padStart(String(r.tools), 6)}  ${padStart(formatTokens(r.tokens), 9)}`)
    .join("\n");
  const totalTools = rows.reduce((n, r) => n + r.tools, 0);
  const totalLine = `${pad("TOTAL", nameW)}  ${padStart(String(totalTools), 6)}  ${padStart(formatTokens(fullTotal), 9)}`;

  const verdict =
    fullTotal <= leanTotal
      ? `Verdict: your setup (~${formatTokens(fullTotal)} tokens of tool schemas) is smaller than ` +
        `the facade (~${formatTokens(leanTotal)} tokens), so mcp-lean would not save context here. ` +
        `It pays off once you run several servers or large toolsets.`
      : `Startup tool-schema savings:    ~${savedPct}%  (~${formatTokens(fullTotal - leanTotal)} tokens reclaimed)`;

  return [
    header,
    sep,
    body,
    sep,
    totalLine,
    "",
    `Eager (all schemas at startup): ~${formatTokens(fullTotal)} tokens`,
    `With mcp-lean (facade only):    ~${formatTokens(leanTotal)} tokens`,
    verdict,
    "",
    "Note: token counts are heuristic estimates for relative comparison, not exact.",
  ].join("\n");
}
