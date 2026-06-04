/**
 * Shared types for mcp-lean.
 */

/** A single upstream MCP server launch definition (stdio or HTTP/SSE). */
export interface UpstreamServerConfig {
  /** stdio transport: executable to spawn. */
  command?: string;
  /** stdio transport: arguments passed to {@link command}. */
  args?: string[];
  /** stdio transport: extra environment variables for the child process. */
  env?: Record<string, string>;
  /** stdio transport: working directory for the child process. */
  cwd?: string;
  /** HTTP / SSE transport: the server URL (use instead of {@link command}). */
  url?: string;
  /** HTTP / SSE transport: extra headers (e.g. Authorization). */
  headers?: Record<string, string>;
  /** Optional human description, surfaced in `mcp-lean audit`. */
  description?: string;
}

/** The mcp-lean config file (mcp-lean.config.json). */
export interface LeanConfig {
  /** Map of upstream server name -> launch definition. */
  mcpServers: Record<string, UpstreamServerConfig>;
  /**
   * Named profiles. A profile is a list of upstream server names (or "*" for all)
   * that are eligible to be proxied. Lets a project scope which servers load.
   */
  profiles?: Record<string, string[]>;
  /**
   * Tools to eagerly activate at startup, as "server/tool" or "server/*".
   * Everything else stays lazy. Defaults to none.
   */
  autoLoad?: string[];
}

/** A tool as advertised by an upstream server. */
export interface UpstreamTool {
  /** The tool name as the upstream server knows it. */
  name: string;
  /** Short, human-readable description. */
  description: string;
  /** Full JSON Schema for the tool's arguments. */
  inputSchema: Record<string, unknown>;
  /** Optional JSON Schema for structured output. */
  outputSchema?: Record<string, unknown>;
}

/** A cached catalog of one upstream server's tools. */
export interface ServerCatalog {
  /** Hash of the launch config, so the cache invalidates when the config changes. */
  configHash: string;
  /** ISO timestamp of when this catalog was fetched. */
  fetchedAt: string;
  /** The tools the server advertised. */
  tools: UpstreamTool[];
}

/** The on-disk catalog cache (.mcp-lean-cache.json), keyed by server name. */
export interface CatalogCacheFile {
  version: 1;
  servers: Record<string, ServerCatalog>;
}

/** A fully-qualified reference to an upstream tool. */
export interface ToolRef {
  server: string;
  tool: string;
}
