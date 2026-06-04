import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  StdioClientTransport,
  getDefaultEnvironment,
} from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

import type {
  ServerCatalog,
  UpstreamServerConfig,
  UpstreamTool,
} from "./types.js";
import type { CatalogStore } from "./catalog.js";
import { hashServerConfig } from "./catalog.js";
import { SERVER_NAME, VERSION } from "./version.js";

type Logger = (msg: string) => void;

/** How long to wait for a single upstream to connect + list its tools. */
const DEFAULT_TIMEOUT_MS = 20_000;

/**
 * Owns the live MCP client connections to every upstream server and the logic for
 * fetching their tool catalogs (cache-first) and proxying tool calls.
 *
 * Connections are established lazily: discovery is served from the on-disk cache
 * when possible, and a server process is only spawned when its catalog is missing
 * or one of its tools is actually invoked.
 */
export class UpstreamManager {
  private readonly clients = new Map<string, Client>();
  private readonly connecting = new Map<string, Promise<Client>>();

  constructor(
    private readonly servers: Record<string, UpstreamServerConfig>,
    private readonly store?: CatalogStore,
    private readonly log: Logger = () => {},
    private readonly timeoutMs: number = DEFAULT_TIMEOUT_MS,
  ) {}

  serverNames(): string[] {
    return Object.keys(this.servers);
  }

  hasServer(name: string): boolean {
    return name in this.servers;
  }

  /** Race a promise against the configured timeout so one bad upstream can't hang us. */
  private withTimeout<T>(p: Promise<T>, label: string): Promise<T> {
    if (!this.timeoutMs || this.timeoutMs <= 0) return p;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`${label} timed out after ${this.timeoutMs}ms`)),
        this.timeoutMs,
      );
      timer.unref?.();
    });
    return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
  }

  private createTransport(cfg: UpstreamServerConfig, kind: "http" | "sse"): Transport {
    const url = new URL(cfg.url!);
    const init = cfg.headers ? { requestInit: { headers: cfg.headers } } : undefined;
    return kind === "http"
      ? new StreamableHTTPClientTransport(url, init)
      : new SSEClientTransport(url, init);
  }

  private async openClient(name: string): Promise<Client> {
    const cfg = this.servers[name];
    if (!cfg) throw new Error(`unknown upstream server "${name}"`);

    const connectWith = async (transport: Transport): Promise<Client> => {
      const client = new Client({ name: `${SERVER_NAME}-proxy`, version: VERSION });
      client.onclose = () => {
        // Drop the dead client so the next request reconnects.
        if (this.clients.get(name) === client) this.clients.delete(name);
      };
      await client.connect(transport);
      // Prime the SDK's per-tool output validators (populated only by listTools), so
      // proxied calls enforce the same outputSchema contract we re-advertise downstream.
      await client.listTools().catch(() => {});
      return client;
    };

    if (cfg.command) {
      const transport = new StdioClientTransport({
        command: cfg.command,
        args: cfg.args ?? [],
        env: { ...getDefaultEnvironment(), ...(cfg.env ?? {}) },
        cwd: cfg.cwd,
        stderr: "inherit",
      });
      return connectWith(transport);
    }

    if (cfg.url) {
      try {
        return await connectWith(this.createTransport(cfg, "http"));
      } catch (err) {
        this.log(
          `[${name}] streamable-http transport failed (${(err as Error).message}); falling back to SSE`,
        );
        return connectWith(this.createTransport(cfg, "sse"));
      }
    }

    throw new Error(`upstream "${name}" has neither "command" nor "url"`);
  }

  /** Get (or establish, de-duplicating concurrent callers) a connected client. */
  async ensureClient(name: string): Promise<Client> {
    const existing = this.clients.get(name);
    if (existing) return existing;

    const inFlight = this.connecting.get(name);
    if (inFlight) return inFlight;

    const promise = this.openClient(name)
      .then((client) => {
        this.clients.set(name, client);
        this.connecting.delete(name);
        return client;
      })
      .catch((err) => {
        this.connecting.delete(name);
        throw err;
      });
    this.connecting.set(name, promise);
    return promise;
  }

  /**
   * Fetch a server's tool catalog. Served from cache unless {@link refresh} is set
   * or the cache is missing/stale; otherwise the server is connected and queried
   * (under a timeout so a slow upstream can't stall discovery).
   */
  async getCatalog(name: string, refresh = false): Promise<ServerCatalog> {
    const cfg = this.servers[name];
    if (!cfg) throw new Error(`unknown upstream server "${name}"`);

    if (!refresh && this.store) {
      const cached = this.store.get(name, cfg);
      if (cached) return cached;
    }

    const fetch = (async (): Promise<ServerCatalog> => {
      const client = await this.ensureClient(name);
      const { tools } = await client.listTools();
      return {
        configHash: hashServerConfig(cfg),
        // Timestamp is informational only; pinned so the module stays deterministic.
        fetchedAt: new Date(0).toISOString(),
        tools: tools.map(
          (t): UpstreamTool => ({
            name: t.name,
            description: t.description ?? "",
            inputSchema: (t.inputSchema as Record<string, unknown>) ?? { type: "object" },
            ...(t.outputSchema
              ? { outputSchema: t.outputSchema as Record<string, unknown> }
              : {}),
          }),
        ),
      };
    })();

    const catalog = await this.withTimeout(fetch, `catalog fetch for "${name}"`);
    this.store?.set(name, catalog);
    return catalog;
  }

  /**
   * Fetch catalogs for every server. Failures are logged and skipped so one broken
   * upstream never sinks discovery for the rest.
   */
  async getAllCatalogs(refresh = false): Promise<Map<string, ServerCatalog>> {
    const out = new Map<string, ServerCatalog>();
    const results = await Promise.allSettled(
      this.serverNames().map(async (name) => [name, await this.getCatalog(name, refresh)] as const),
    );
    for (const r of results) {
      if (r.status === "fulfilled") out.set(r.value[0], r.value[1]);
      else this.log(`failed to load catalog: ${(r.reason as Error).message}`);
    }
    return out;
  }

  /** Proxy a tool call to the named upstream server. */
  async callTool(server: string, tool: string, args: unknown): Promise<CallToolResult> {
    const client = await this.ensureClient(server);
    return (await client.callTool({
      name: tool,
      arguments: (args ?? {}) as Record<string, unknown>,
    })) as CallToolResult;
  }

  /**
   * Close every connection — both established and still-connecting — so no spawned
   * upstream child process is orphaned, even if shutdown races an in-flight connect.
   */
  async closeAll(): Promise<void> {
    const clients = [...this.clients.values()];
    const pending = [...this.connecting.values()];
    this.clients.clear();
    this.connecting.clear();
    await Promise.allSettled([
      ...clients.map((c) => c.close()),
      // A connect that resolves during shutdown must still be closed.
      ...pending.map((p) => p.then((c) => c.close()).catch(() => {})),
    ]);
  }
}
