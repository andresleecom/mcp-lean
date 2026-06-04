import { readFileSync, existsSync } from "node:fs";
import { resolve, isAbsolute } from "node:path";
import type { LeanConfig, UpstreamServerConfig } from "./types.js";

/** Config file names mcp-lean looks for, in priority order. */
export const NATIVE_CONFIG_NAMES = ["mcp-lean.config.json", ".mcp-lean.json"];

/** Existing-ecosystem config files mcp-lean can import upstreams from. */
export const IMPORTABLE_CONFIG_NAMES = [".mcp.json", "claude_desktop_config.json"];

export interface LoadedConfig {
  config: LeanConfig;
  /** Absolute path the config was read from. */
  path: string;
  /** True when the source was an existing .mcp.json / desktop config we imported. */
  imported: boolean;
}

/** Thrown when no config file could be found (distinct from a found-but-invalid one). */
export class ConfigNotFoundError extends Error {
  override name = "ConfigNotFoundError";
}

function readJson(path: string): unknown {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (err) {
    throw new Error(`could not read config file ${path}: ${(err as Error).message}`);
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`config file ${path} is not valid JSON: ${(err as Error).message}`);
  }
}

/**
 * Heuristic: does this upstream entry actually point back at mcp-lean itself?
 * Used to avoid the proxy recursively proxying itself when importing a config
 * that already lists mcp-lean as a server.
 */
export function looksLikeSelf(name: string, cfg: UpstreamServerConfig): boolean {
  if (/(^|[^a-z])mcp-?lean([^a-z]|$)/i.test(name)) return true;
  const hay = [cfg.command ?? "", ...(cfg.args ?? []), cfg.url ?? ""].join(" ");
  return /mcp-lean/i.test(hay);
}

function isStringMap(v: unknown): v is Record<string, string> {
  return (
    typeof v === "object" &&
    v !== null &&
    !Array.isArray(v) &&
    Object.values(v).every((x) => typeof x === "string")
  );
}

function normalizeServers(
  raw: Record<string, UpstreamServerConfig>,
): Record<string, UpstreamServerConfig> {
  const out: Record<string, UpstreamServerConfig> = {};
  for (const [name, cfg] of Object.entries(raw)) {
    if (looksLikeSelf(name, cfg)) continue; // never proxy ourselves

    const command = typeof cfg.command === "string" ? cfg.command.trim() : undefined;
    const url = typeof cfg.url === "string" ? cfg.url.trim() : undefined;
    const hasStdio = !!command;
    const hasHttp = !!url;
    if (!hasStdio && !hasHttp) {
      throw new Error(`upstream server "${name}" must define a non-empty "command" or "url"`);
    }
    if (hasHttp) {
      try {
        new URL(url!);
      } catch {
        throw new Error(`upstream server "${name}" has an invalid "url": ${cfg.url}`);
      }
    }
    if (cfg.args !== undefined && !Array.isArray(cfg.args)) {
      throw new Error(`upstream server "${name}" field "args" must be an array of strings`);
    }
    if (cfg.env !== undefined && !isStringMap(cfg.env)) {
      throw new Error(`upstream server "${name}" field "env" must be a map of string to string`);
    }
    if (cfg.headers !== undefined && !isStringMap(cfg.headers)) {
      throw new Error(`upstream server "${name}" field "headers" must be a map of string to string`);
    }

    out[name] = {
      ...cfg,
      ...(hasStdio ? { command } : {}),
      ...(hasHttp ? { url } : {}),
    };
  }
  return out;
}

/** Parse a native mcp-lean config object into a validated {@link LeanConfig}. */
export function parseConfig(data: unknown): LeanConfig {
  if (!data || typeof data !== "object") {
    throw new Error("config must be a JSON object");
  }
  const obj = data as Record<string, unknown>;
  const rawServers = (obj.mcpServers ?? {}) as Record<string, UpstreamServerConfig>;
  if (typeof rawServers !== "object" || rawServers === null) {
    throw new Error('config "mcpServers" must be an object');
  }
  const config: LeanConfig = {
    mcpServers: normalizeServers(rawServers),
  };
  if (obj.profiles && typeof obj.profiles === "object") {
    config.profiles = obj.profiles as Record<string, string[]>;
  }
  if (Array.isArray(obj.autoLoad)) {
    config.autoLoad = obj.autoLoad as string[];
  }
  return config;
}

function findConfigInCwd(cwd: string): { path: string; imported: boolean } | null {
  for (const name of NATIVE_CONFIG_NAMES) {
    const p = resolve(cwd, name);
    if (existsSync(p)) return { path: p, imported: false };
  }
  for (const name of IMPORTABLE_CONFIG_NAMES) {
    const p = resolve(cwd, name);
    if (existsSync(p)) return { path: p, imported: true };
  }
  return null;
}

export interface LoadConfigOptions {
  /** Explicit config path (from --config). */
  configPath?: string;
  /** Directory to search when no explicit path is given. Defaults to process.cwd(). */
  cwd?: string;
}

/**
 * Locate and load the effective config. Prefers a native mcp-lean config, then
 * falls back to importing an existing .mcp.json / claude_desktop_config.json.
 */
export function loadConfig(opts: LoadConfigOptions = {}): LoadedConfig {
  const cwd = opts.cwd ?? process.cwd();

  let path: string;
  let imported: boolean;
  if (opts.configPath) {
    path = isAbsolute(opts.configPath) ? opts.configPath : resolve(cwd, opts.configPath);
    if (!existsSync(path)) throw new Error(`config file not found: ${path}`);
    imported = !NATIVE_CONFIG_NAMES.some((n) => path.endsWith(n));
  } else {
    const found = findConfigInCwd(cwd);
    if (!found) {
      throw new ConfigNotFoundError(
        `no config found. Looked for ${[...NATIVE_CONFIG_NAMES, ...IMPORTABLE_CONFIG_NAMES].join(", ")} in ${cwd}. ` +
          `Run "mcp-lean init" to create one.`,
      );
    }
    path = found.path;
    imported = found.imported;
  }

  const config = parseConfig(readJson(path));
  return { config, path, imported };
}

/**
 * Resolve which upstream servers are eligible given an optional profile.
 * A profile is a list of server names; "*" means "all". Unknown profile names
 * throw. With no profile, all configured servers are eligible.
 */
export function resolveEligibleServers(
  config: LeanConfig,
  profileName?: string,
): Record<string, UpstreamServerConfig> {
  if (!profileName) return config.mcpServers;

  const profile = config.profiles?.[profileName];
  if (!profile) {
    const available = Object.keys(config.profiles ?? {});
    throw new Error(
      `unknown profile "${profileName}"` +
        (available.length ? `. Available: ${available.join(", ")}` : " (no profiles defined)"),
    );
  }
  if (profile.includes("*")) return config.mcpServers;

  const out: Record<string, UpstreamServerConfig> = {};
  for (const name of profile) {
    const cfg = config.mcpServers[name];
    if (cfg) out[name] = cfg;
  }
  return out;
}
