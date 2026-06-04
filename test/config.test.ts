import { describe, it, expect } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  parseConfig,
  resolveEligibleServers,
  looksLikeSelf,
  loadConfig,
  ConfigNotFoundError,
} from "../src/config.js";

describe("parseConfig", () => {
  it("accepts a valid config", () => {
    const cfg = parseConfig({
      mcpServers: { fs: { command: "node", args: ["fs.js"] }, web: { url: "https://x.example/mcp" } },
      profiles: { data: ["fs"] },
    });
    expect(Object.keys(cfg.mcpServers)).toEqual(["fs", "web"]);
    expect(cfg.profiles?.data).toEqual(["fs"]);
  });

  it("throws when a server has neither command nor url", () => {
    expect(() => parseConfig({ mcpServers: { broken: { description: "nope" } } })).toThrow();
  });

  it("filters out servers that point back at mcp-lean", () => {
    const cfg = parseConfig({
      mcpServers: {
        lean: { command: "npx", args: ["-y", "mcp-lean"] },
        fs: { command: "node", args: ["fs.js"] },
      },
    });
    expect(Object.keys(cfg.mcpServers)).toEqual(["fs"]);
  });

  it("throws on a non-object", () => {
    expect(() => parseConfig(42)).toThrow();
  });

  it("rejects a whitespace-only command", () => {
    expect(() => parseConfig({ mcpServers: { x: { command: "   " } } })).toThrow();
  });

  it("rejects an invalid url at load time", () => {
    expect(() => parseConfig({ mcpServers: { x: { url: "not a url" } } })).toThrow(/invalid "url"/);
  });

  it("trims command/url", () => {
    const cfg = parseConfig({ mcpServers: { x: { command: "  node  " } } });
    expect(cfg.mcpServers.x!.command).toBe("node");
  });

  it("rejects non-array args and non-string-map env/headers", () => {
    expect(() => parseConfig({ mcpServers: { x: { command: "node", args: "oops" } } })).toThrow(/args/);
    expect(() => parseConfig({ mcpServers: { x: { command: "node", env: { K: 1 } } } })).toThrow(/env/);
    expect(() =>
      parseConfig({ mcpServers: { x: { url: "https://x/mcp", headers: { A: true } } } }),
    ).toThrow(/headers/);
  });
});

describe("loadConfig", () => {
  it("throws ConfigNotFoundError when no config exists", () => {
    const empty = mkdtempSync(join(tmpdir(), "mcp-lean-test-"));
    expect(() => loadConfig({ cwd: empty })).toThrow(ConfigNotFoundError);
  });
});

describe("looksLikeSelf", () => {
  it("detects by name", () => {
    expect(looksLikeSelf("mcp-lean", { command: "x" })).toBe(true);
    expect(looksLikeSelf("lean", { command: "node", args: ["mcp-lean/dist/index.js"] })).toBe(true);
  });
  it("does not flag unrelated servers", () => {
    expect(looksLikeSelf("filesystem", { command: "node", args: ["fs.js"] })).toBe(false);
  });
});

describe("resolveEligibleServers", () => {
  const config = parseConfig({
    mcpServers: {
      fs: { command: "a" },
      web: { command: "b" },
      db: { command: "c" },
    },
    profiles: { lite: ["fs"], everything: ["*"] },
  });

  it("returns all servers with no profile", () => {
    expect(Object.keys(resolveEligibleServers(config))).toHaveLength(3);
  });

  it("filters to a named profile", () => {
    expect(Object.keys(resolveEligibleServers(config, "lite"))).toEqual(["fs"]);
  });

  it("treats * as all", () => {
    expect(Object.keys(resolveEligibleServers(config, "everything"))).toHaveLength(3);
  });

  it("throws on an unknown profile", () => {
    expect(() => resolveEligibleServers(config, "nope")).toThrow();
  });
});
