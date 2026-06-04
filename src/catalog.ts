import { readFileSync, writeFileSync, existsSync, renameSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import type {
  CatalogCacheFile,
  ServerCatalog,
  UpstreamServerConfig,
} from "./types.js";

/** Default catalog cache filename, written next to the config. */
export const CACHE_FILENAME = ".mcp-lean-cache.json";

/** Deterministically order a string map so it hashes stably regardless of key order. */
function sortedEntries(obj?: Record<string, string>): [string, string][] {
  if (!obj) return [];
  return Object.entries(obj).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Stable hash of a server's launch config. If any input that can change which tools
 * a server advertises (command/args/url/cwd/env/headers) changes, the hash changes
 * and the cached catalog is treated as stale.
 */
export function hashServerConfig(cfg: UpstreamServerConfig): string {
  const canonical = JSON.stringify({
    command: cfg.command ?? null,
    args: cfg.args ?? [],
    url: cfg.url ?? null,
    cwd: cfg.cwd ?? null,
    env: sortedEntries(cfg.env),
    headers: sortedEntries(cfg.headers),
  });
  return createHash("sha256").update(canonical).digest("hex").slice(0, 16);
}

/**
 * A small persistent cache of upstream tool catalogs. Lets discovery
 * (search/list) work without spawning every upstream server on startup.
 */
export class CatalogStore {
  private data: CatalogCacheFile = { version: 1, servers: {} };

  constructor(private readonly path: string) {}

  /** Open (or create) a cache store rooted at the given directory. */
  static open(dir: string, filename = CACHE_FILENAME): CatalogStore {
    const store = new CatalogStore(resolve(dir, filename));
    store.load();
    return store;
  }

  private load(): void {
    if (!existsSync(this.path)) return;
    try {
      const parsed = JSON.parse(readFileSync(this.path, "utf8")) as CatalogCacheFile;
      if (parsed && parsed.version === 1 && parsed.servers) {
        this.data = parsed;
      }
    } catch {
      // A corrupt cache is never fatal — just start fresh.
      this.data = { version: 1, servers: {} };
    }
  }

  /** Return the cached catalog for a server iff it matches the current config hash. */
  get(name: string, cfg: UpstreamServerConfig): ServerCatalog | undefined {
    const entry = this.data.servers[name];
    if (!entry) return undefined;
    if (entry.configHash !== hashServerConfig(cfg)) return undefined;
    return entry;
  }

  /** Store (or replace) the catalog for a server. */
  set(name: string, catalog: ServerCatalog): void {
    this.data.servers[name] = catalog;
  }

  /** Remove servers from the cache that are no longer in the eligible set. */
  prune(eligibleNames: Set<string>): void {
    for (const name of Object.keys(this.data.servers)) {
      if (!eligibleNames.has(name)) delete this.data.servers[name];
    }
  }

  /**
   * Persist the cache to disk atomically (write a temp file, then rename into place)
   * so a crash or a concurrent reader never sees a half-written file. Best-effort:
   * never throws, since caching is an optimization, not a requirement.
   */
  save(): void {
    const tmp = `${this.path}.tmp`;
    try {
      writeFileSync(tmp, JSON.stringify(this.data, null, 2));
      renameSync(tmp, this.path); // rename is atomic on the same volume (POSIX + NTFS)
    } catch {
      // Read-only/locked filesystem etc. — leave any existing cache untouched.
    }
  }
}
