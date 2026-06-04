import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
} from "@modelcontextprotocol/sdk/types.js";

import type { ServerCatalog, ToolRef, UpstreamTool } from "./types.js";
import type { UpstreamManager } from "./upstream.js";
import { searchTools, type IndexedTool } from "./search.js";
import { exposedName, isWildcard, parseRef } from "./refs.js";
import { SERVER_NAME, VERSION } from "./version.js";

interface ActiveTool {
  server: string;
  tool: UpstreamTool;
}

function text(s: string, isError = false): CallToolResult {
  return { content: [{ type: "text", text: s }], ...(isError ? { isError: true } : {}) };
}

const SEARCH_SCHEMA = {
  type: "object",
  properties: {
    query: {
      type: "string",
      description: "Keywords describing the capability you need (e.g. 'read file', 'open PR').",
    },
    limit: {
      type: "integer",
      description: "Max results to return.",
      minimum: 1,
      maximum: 50,
      default: 10,
    },
  },
  required: ["query"],
} as const;

const LIST_SCHEMA = {
  type: "object",
  properties: {
    server: {
      type: "string",
      description: "Optional: only list tools from this upstream server.",
    },
  },
} as const;

const LOAD_SCHEMA = {
  type: "object",
  properties: {
    tools: {
      type: "array",
      items: { type: "string" },
      description:
        'Tools to activate, each as "server/tool" (or "server/*" for all of a server). ' +
        "Once loaded they appear as first-class tools you can call directly.",
    },
  },
  required: ["tools"],
} as const;

const UNLOAD_SCHEMA = {
  type: "object",
  properties: {
    tools: {
      type: "array",
      items: { type: "string" },
      description: 'Tools to deactivate ("server/tool"). Omit to unload everything.',
    },
  },
} as const;

const DESCRIBE_SCHEMA = {
  type: "object",
  properties: {
    tool: { type: "string", description: 'Tool to describe, as "server/tool".' },
  },
  required: ["tool"],
} as const;

/**
 * The mcp-lean facade server. Presents a tiny, fixed set of meta-tools to the
 * client and only materializes upstream tool schemas on demand, then routes calls
 * through to the real upstream servers.
 */
export class LeanServer {
  readonly server: Server;
  private catalogs = new Map<string, ServerCatalog>();
  private index: IndexedTool[] = [];
  private readonly active = new Map<string, ActiveTool>();

  constructor(
    private readonly manager: UpstreamManager,
    private readonly opts: { autoLoad?: string[] } = {},
  ) {
    this.server = new Server(
      { name: SERVER_NAME, version: VERSION },
      { capabilities: { tools: { listChanged: true } } },
    );
    this.registerHandlers();
  }

  private hydration: Promise<void> | null = null;

  /**
   * Load catalogs, build the search index, and apply any autoLoad rules — once,
   * memoized. Safe to call eagerly (serve kicks this off in the background) or to
   * leave to the first facade call: every handler awaits {@link ensureReady} so a
   * client that calls search the instant it connects still gets correct results,
   * without the facade ever blocking on catalog hydration.
   */
  ensureReady(): Promise<void> {
    if (!this.hydration) this.hydration = this.hydrate();
    return this.hydration;
  }

  /** Backwards-compatible alias for {@link ensureReady}. */
  init(): Promise<void> {
    return this.ensureReady();
  }

  private async hydrate(): Promise<void> {
    this.catalogs = await this.manager.getAllCatalogs();
    this.rebuildIndex();
    if (this.opts.autoLoad?.length) {
      this.activate(this.opts.autoLoad);
    }
    this.notifyToolsChanged();
  }

  private rebuildIndex(): void {
    const index: IndexedTool[] = [];
    for (const [server, catalog] of this.catalogs) {
      for (const tool of catalog.tools) index.push({ server, tool });
    }
    this.index = index;
  }

  private findTool(server: string, tool: string): UpstreamTool | undefined {
    return this.catalogs.get(server)?.tools.find((t) => t.name === tool);
  }

  /** Resolve a ref string to concrete (server, tool) pairs, expanding wildcards. */
  private resolve(refStr: string): { ok: ToolRef[] } | { error: string } {
    const parsed = parseRef(refStr);
    if ("error" in parsed) return { error: parsed.error };
    if (!this.manager.hasServer(parsed.server)) {
      return { error: `unknown server "${parsed.server}"` };
    }
    if (isWildcard(parsed)) {
      const cat = this.catalogs.get(parsed.server);
      if (!cat) return { error: `no catalog for server "${parsed.server}"` };
      return { ok: cat.tools.map((t) => ({ server: parsed.server, tool: t.name })) };
    }
    if (!this.findTool(parsed.server, parsed.tool)) {
      return { error: `tool "${parsed.tool}" not found on server "${parsed.server}"` };
    }
    return { ok: [parsed] };
  }

  /**
   * Activate tools (without emitting notifications). Returns the names newly added,
   * the ones already active (idempotent), and any errors (including the rare case of
   * two distinct upstream tools mapping to the same exposed name).
   */
  private activate(refStrs: string[]): {
    loaded: string[];
    alreadyActive: string[];
    errors: string[];
  } {
    const loaded: string[] = [];
    const alreadyActive: string[] = [];
    const errors: string[] = [];
    for (const refStr of refStrs) {
      const res = this.resolve(refStr);
      if ("error" in res) {
        errors.push(`${refStr}: ${res.error}`);
        continue;
      }
      for (const ref of res.ok) {
        const tool = this.findTool(ref.server, ref.tool);
        if (!tool) continue;
        const name = exposedName(ref);
        const existing = this.active.get(name);
        if (existing) {
          if (existing.server !== ref.server || existing.tool.name !== ref.tool) {
            errors.push(
              `${ref.server}/${ref.tool}: exposed name "${name}" collides with already-loaded ` +
                `${existing.server}/${existing.tool.name}`,
            );
          } else {
            alreadyActive.push(name);
          }
          continue;
        }
        this.active.set(name, { server: ref.server, tool });
        loaded.push(name);
      }
    }
    return { loaded, alreadyActive, errors };
  }

  private notifyToolsChanged(): void {
    // Fire-and-forget. sendToolListChanged rejects asynchronously when the transport
    // isn't connected yet (e.g. init() runs before connect), so swallow both a sync
    // throw and an async rejection — the next tools/list call reflects the change anyway.
    Promise.resolve()
      .then(() => this.server.sendToolListChanged())
      .catch(() => {});
  }

  private registerHandlers(): void {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => {
      return { tools: this.listExposedTools() };
    });

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;
      switch (name) {
        case "search_tools":
          return this.handleSearch(args);
        case "list_tools":
          return this.handleList(args);
        case "load_tools":
          return this.handleLoad(args);
        case "unload_tools":
          return this.handleUnload(args);
        case "describe_tool":
          return this.handleDescribe(args);
        default:
          return this.handleProxiedCall(name, args);
      }
    });
  }

  /** The tool list advertised to the client: fixed facade tools + active tools. */
  private listExposedTools() {
    const facade = [
      {
        name: "search_tools",
        description:
          `Search across ${this.index.length} tools from ${this.catalogs.size} connected MCP ` +
          "server(s) by keyword. Returns one-line matches. The full schemas are NOT loaded " +
          "until you call load_tools — this is what keeps the context window small.",
        inputSchema: SEARCH_SCHEMA,
      },
      {
        name: "list_tools",
        description:
          "List the names + one-line descriptions of all available upstream tools " +
          "(optionally filtered to one server). Use search_tools to find by capability.",
        inputSchema: LIST_SCHEMA,
      },
      {
        name: "load_tools",
        description:
          "Activate one or more upstream tools by name. After loading, each appears as a " +
          'first-class tool (named "server__tool") that you can call directly with its real ' +
          "arguments. Load only what you need.",
        inputSchema: LOAD_SCHEMA,
      },
      {
        name: "unload_tools",
        description:
          "Deactivate previously loaded tools to reclaim context window. Omit the argument to " +
          "unload all of them.",
        inputSchema: UNLOAD_SCHEMA,
      },
      {
        name: "describe_tool",
        description:
          "Show the full JSON schema of a single upstream tool WITHOUT activating it. Handy to " +
          "inspect arguments before deciding to load.",
        inputSchema: DESCRIBE_SCHEMA,
      },
    ];

    const activeTools = [...this.active.entries()].map(([name, { tool }]) => ({
      name,
      description: tool.description,
      inputSchema: tool.inputSchema,
      ...(tool.outputSchema ? { outputSchema: tool.outputSchema } : {}),
    }));

    return [...facade, ...activeTools];
  }

  private async handleSearch(args: unknown): Promise<CallToolResult> {
    await this.ensureReady();
    const { query, limit } = (args ?? {}) as { query?: string; limit?: number };
    if (!query || typeof query !== "string") {
      return text('search_tools requires a "query" string.', true);
    }
    // Normalize limit: 0/negative/NaN/non-integer fall back to the default rather
    // than silently suppressing all matches (`??` alone would keep a literal 0).
    const n =
      typeof limit === "number" && Number.isFinite(limit) && limit > 0
        ? Math.min(50, Math.floor(limit))
        : 10;
    const hits = searchTools(this.index, query, n);
    if (hits.length === 0) {
      return text(`No tools matched "${query}". Try list_tools to browse everything.`);
    }
    const lines = hits.map((h) => {
      const desc = h.tool.description ? ` — ${firstLine(h.tool.description)}` : "";
      return `${h.server}/${h.tool.name}${desc}`;
    });
    return text(
      `${hits.length} match(es) for "${query}":\n\n${lines.join("\n")}\n\n` +
        `Call load_tools with e.g. { "tools": ["${hits[0]!.server}/${hits[0]!.tool.name}"] } to use one.`,
    );
  }

  private async handleList(args: unknown): Promise<CallToolResult> {
    await this.ensureReady();
    const { server } = (args ?? {}) as { server?: string };
    if (server && !this.manager.hasServer(server)) {
      return text(`Unknown server "${server}". Known: ${this.manager.serverNames().join(", ")}`, true);
    }
    const groups: string[] = [];
    for (const [srv, catalog] of this.catalogs) {
      if (server && srv !== server) continue;
      const lines = catalog.tools.map((t) => `  ${srv}/${t.name} — ${firstLine(t.description)}`);
      groups.push(`${srv} (${catalog.tools.length} tools):\n${lines.join("\n")}`);
    }
    if (groups.length === 0) return text("No tools available.");
    return text(groups.join("\n\n"));
  }

  private async handleLoad(args: unknown): Promise<CallToolResult> {
    await this.ensureReady();
    const { tools } = (args ?? {}) as { tools?: unknown };
    if (!Array.isArray(tools) || tools.length === 0) {
      return text('load_tools requires a non-empty "tools" array of "server/tool" strings.', true);
    }
    const { loaded, alreadyActive, errors } = this.activate(tools.map(String));
    if (loaded.length > 0) this.notifyToolsChanged();

    const parts: string[] = [];
    if (loaded.length > 0) {
      const schemas = loaded
        .map((name) => {
          const entry = this.active.get(name)!;
          return `### ${name}\n${entry.tool.description}\nargs: ${JSON.stringify(entry.tool.inputSchema)}`;
        })
        .join("\n\n");
      parts.push(
        `Loaded ${loaded.length} tool(s); they are now callable directly:\n\n${schemas}`,
      );
    }
    if (alreadyActive.length > 0) {
      parts.push(`Already active (callable): ${alreadyActive.join(", ")}`);
    }
    if (errors.length > 0) parts.push(`Could not load:\n- ${errors.join("\n- ")}`);

    // Only an error if nothing ended up usable (i.e. every requested tool failed).
    const isError = loaded.length === 0 && alreadyActive.length === 0;
    return text(parts.join("\n\n") || "Nothing to load.", isError);
  }

  private async handleUnload(args: unknown): Promise<CallToolResult> {
    await this.ensureReady();
    const { tools } = (args ?? {}) as { tools?: unknown };
    let removed = 0;
    if (!Array.isArray(tools) || tools.length === 0) {
      removed = this.active.size;
      this.active.clear();
    } else {
      for (const refStr of tools.map(String)) {
        const res = this.resolve(refStr);
        if ("error" in res) continue;
        for (const ref of res.ok) {
          if (this.active.delete(exposedName(ref))) removed++;
        }
      }
    }
    if (removed > 0) this.notifyToolsChanged();
    return text(`Unloaded ${removed} tool(s). ${this.active.size} still active.`);
  }

  private async handleDescribe(args: unknown): Promise<CallToolResult> {
    await this.ensureReady();
    const { tool } = (args ?? {}) as { tool?: string };
    if (!tool || typeof tool !== "string") {
      return text('describe_tool requires a "tool" string ("server/tool").', true);
    }
    const parsed = parseRef(tool);
    if (!("error" in parsed) && isWildcard(parsed)) {
      return text(
        'describe_tool takes a single "server/tool", not a wildcard. Use list_tools to browse.',
        true,
      );
    }
    const res = this.resolve(tool);
    if ("error" in res) return text(res.error, true);
    const lines = res.ok.map((ref) => {
      const t = this.findTool(ref.server, ref.tool)!;
      return `${ref.server}/${ref.tool}\n${t.description}\n\n${JSON.stringify(t.inputSchema, null, 2)}`;
    });
    return text(lines.join("\n\n---\n\n"));
  }

  private async handleProxiedCall(name: string, args: unknown): Promise<CallToolResult> {
    await this.ensureReady();
    // Prefer the explicit active registry; fall back to any known tool so a client
    // can call "server__tool" directly without a prior load_tools round-trip.
    const entry = this.active.get(name) ?? this.lookupKnown(name);
    if (!entry) {
      return text(
        `Unknown tool "${name}". Use search_tools / list_tools to discover, then load_tools.`,
        true,
      );
    }
    try {
      return await this.manager.callTool(entry.server, entry.tool.name, args);
    } catch (err) {
      return text(`Error calling ${entry.server}/${entry.tool.name}: ${(err as Error).message}`, true);
    }
  }

  /** Find a tool by its exposed "server__tool" name across all catalogs. */
  private lookupKnown(name: string): ActiveTool | undefined {
    for (const { server, tool } of this.index) {
      if (exposedName({ server, tool: tool.name }) === name) return { server, tool };
    }
    return undefined;
  }
}

function firstLine(s: string): string {
  const line = (s ?? "").split("\n", 1)[0]!.trim();
  return line.length > 120 ? `${line.slice(0, 117)}...` : line;
}
