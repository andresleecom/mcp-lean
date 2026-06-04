import { existsSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import {
  loadConfig,
  resolveEligibleServers,
  NATIVE_CONFIG_NAMES,
  ConfigNotFoundError,
} from "./config.js";
import { CatalogStore } from "./catalog.js";
import { UpstreamManager } from "./upstream.js";
import { LeanServer } from "./server.js";
import { auditCatalogs, formatAuditReport } from "./audit.js";
import { VERSION } from "./version.js";

interface ParsedArgs {
  command: string;
  config?: string;
  profile?: string;
  cwd: string;
  force: boolean;
  help: boolean;
  version: boolean;
}

function parseArgs(argv: string[]): ParsedArgs {
  const out: ParsedArgs = {
    command: "",
    cwd: process.cwd(),
    force: false,
    help: false,
    version: false,
  };
  const positionals: string[] = [];
  let i = 0;
  // Consume the next token as a value, rejecting a missing value or another flag.
  const takeValue = (flag: string): string => {
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("-")) {
      throw new Error(`option ${flag} requires a value`);
    }
    return argv[++i]!;
  };
  for (; i < argv.length; i++) {
    const a = argv[i]!;
    switch (a) {
      case "-h":
      case "--help":
        out.help = true;
        break;
      case "-v":
      case "--version":
        out.version = true;
        break;
      case "-f":
      case "--force":
        out.force = true;
        break;
      case "--config":
      case "-c":
        out.config = takeValue(a);
        break;
      case "--profile":
      case "-p":
        out.profile = takeValue(a);
        break;
      case "--cwd":
        out.cwd = resolve(takeValue(a));
        break;
      default:
        if (a.startsWith("--config=")) out.config = a.slice("--config=".length);
        else if (a.startsWith("--profile=")) out.profile = a.slice("--profile=".length);
        else if (!a.startsWith("-")) positionals.push(a);
        break;
    }
  }
  out.command = positionals[0] ?? "serve";
  return out;
}

const HELP = `mcp-lean v${VERSION} — a lazy-loading MCP proxy that keeps your agent's context small.

USAGE
  mcp-lean [serve] [options]     Run the proxy (stdio). This is what your MCP client launches.
  mcp-lean audit [options]       Measure how many startup tokens the proxy saves.
  mcp-lean init [options]        Create mcp-lean.config.json (imports an existing .mcp.json / claude_desktop_config.json).
  mcp-lean refresh [options]     Re-fetch upstream catalogs into the cache.

OPTIONS
  -c, --config <path>   Path to config (default: mcp-lean.config.json / .mcp.json in cwd).
  -p, --profile <name>  Only proxy servers in this named profile.
      --cwd <dir>       Directory to resolve config/cache from (default: process cwd).
  -f, --force           Overwrite existing files (init).
  -h, --help            Show this help.
  -v, --version         Show version.

Point your MCP client at the proxy instead of the raw servers, e.g. in .mcp.json:
  { "mcpServers": { "lean": { "command": "npx", "args": ["-y", "mcp-lean"] } } }
`;

/** Stderr logger — the only safe channel while the stdio protocol owns stdout. */
function elog(msg: string): void {
  process.stderr.write(`[mcp-lean] ${msg}\n`);
}

async function cmdServe(args: ParsedArgs): Promise<void> {
  const loaded = loadConfig({ configPath: args.config, cwd: args.cwd });
  const servers = resolveEligibleServers(loaded.config, args.profile);
  const names = Object.keys(servers);
  if (names.length === 0) {
    elog("warning: no eligible upstream servers — only facade tools will be available.");
  }

  const dir = dirname(loaded.path);
  const store = CatalogStore.open(dir);
  store.prune(new Set(names));

  const manager = new UpstreamManager(servers, store, elog);
  const lean = new LeanServer(manager, { autoLoad: loaded.config.autoLoad });

  let shuttingDown = false;
  const shutdown = async (code = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    await manager.closeAll();
    process.exit(code);
  };
  lean.server.onclose = () => void shutdown(0);
  process.on("SIGINT", () => void shutdown(0));
  process.on("SIGTERM", () => void shutdown(0));
  // A client disconnecting by closing the stdio pipe is the normal stop signal — and
  // the dominant one on Windows, where SIGTERM isn't delivered the way it is on POSIX.
  process.stdin.on("end", () => void shutdown(0));
  process.stdin.on("close", () => void shutdown(0));

  // Bring the facade up immediately, then hydrate upstream catalogs in the background
  // so a cold cache or a slow upstream never delays the proxy becoming ready.
  const transport = new StdioServerTransport();
  await lean.server.connect(transport);
  elog(`ready — facade live; hydrating ${names.length} upstream catalog(s) in the background.`);
  lean
    .init()
    .then(() => {
      store.save();
      elog(`catalogs ready — ${names.length} server(s) [${names.join(", ")}] proxied.`);
    })
    .catch((err) => elog(`catalog hydration error: ${(err as Error).message}`));
}

async function cmdAudit(args: ParsedArgs): Promise<void> {
  const loaded = loadConfig({ configPath: args.config, cwd: args.cwd });
  const servers = resolveEligibleServers(loaded.config, args.profile);
  const store = CatalogStore.open(dirname(loaded.path));
  const manager = new UpstreamManager(servers, store, elog);
  process.stdout.write(`Connecting to ${Object.keys(servers).length} upstream server(s)...\n\n`);
  const catalogs = await manager.getAllCatalogs(true);
  store.save();
  await manager.closeAll();
  process.stdout.write(formatAuditReport(auditCatalogs(catalogs)) + "\n");
}

async function cmdRefresh(args: ParsedArgs): Promise<void> {
  const loaded = loadConfig({ configPath: args.config, cwd: args.cwd });
  const servers = resolveEligibleServers(loaded.config, args.profile);
  const store = CatalogStore.open(dirname(loaded.path));
  store.prune(new Set(Object.keys(servers)));
  const manager = new UpstreamManager(servers, store, elog);
  const catalogs = await manager.getAllCatalogs(true);
  store.save();
  await manager.closeAll();
  const total = [...catalogs.values()].reduce((n, c) => n + c.tools.length, 0);
  process.stdout.write(`Refreshed ${catalogs.size} server(s), ${total} tool(s) cached.\n`);
}

function cmdInit(args: ParsedArgs): void {
  const target = resolve(args.cwd, "mcp-lean.config.json");
  const nativeExists = NATIVE_CONFIG_NAMES.some((n) => existsSync(resolve(args.cwd, n)));
  if (nativeExists && !args.force) {
    process.stdout.write(`A config already exists in ${args.cwd}. Use --force to overwrite.\n`);
    return;
  }

  let servers: Record<string, unknown>;
  let note: string;
  try {
    // Reuse loadConfig's import fallback to pull in an existing
    // .mcp.json / claude_desktop_config.json.
    const loaded = loadConfig({ cwd: args.cwd });
    servers = loaded.config.mcpServers;
    note = loaded.imported
      ? `Imported ${Object.keys(servers).length} server(s) from ${loaded.path}.`
      : `Reusing servers from ${loaded.path}.`;
  } catch (err) {
    // Only fall back to a starter when nothing was found. A found-but-invalid config
    // is surfaced to the user instead of being silently masked.
    if (!(err instanceof ConfigNotFoundError)) throw err;
    servers = {
      "everything-example": {
        command: "npx",
        args: ["-y", "@modelcontextprotocol/server-everything"],
      },
    };
    note = "No existing config found — wrote a starter with one example server.";
  }

  const config = {
    mcpServers: servers,
    profiles: { all: ["*"] },
    autoLoad: [],
  };
  writeFileSync(target, JSON.stringify(config, null, 2) + "\n");
  process.stdout.write(
    `${note}\nWrote ${target}\n\n` +
      `Next: point your MCP client at the proxy, e.g. in .mcp.json:\n` +
      `  { "mcpServers": { "lean": { "command": "npx", "args": ["-y", "mcp-lean"] } } }\n` +
      `Then run "mcp-lean audit" to see the token savings.\n`,
  );
}

/** Entry point. Returns a process exit code. */
export async function run(argv: string[] = process.argv.slice(2)): Promise<number> {
  let args: ParsedArgs;
  try {
    args = parseArgs(argv);
  } catch (err) {
    process.stderr.write(`[mcp-lean] error: ${(err as Error).message}\n`);
    return 1;
  }
  if (args.version) {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }
  if (args.help) {
    process.stdout.write(HELP);
    return 0;
  }

  try {
    switch (args.command) {
      case "serve":
        await cmdServe(args);
        return 0; // serve keeps the process alive; never resolves to exit here
      case "audit":
        await cmdAudit(args);
        return 0;
      case "refresh":
        await cmdRefresh(args);
        return 0;
      case "init":
        cmdInit(args);
        return 0;
      default:
        process.stderr.write(`Unknown command "${args.command}".\n\n${HELP}`);
        return 1;
    }
  } catch (err) {
    process.stderr.write(`[mcp-lean] error: ${(err as Error).message}\n`);
    return 1;
  }
}
