import { describe, it, expect } from "vitest";
import { hashServerConfig } from "../src/catalog.js";

describe("hashServerConfig", () => {
  it("changes when the command or args change", () => {
    const a = hashServerConfig({ command: "node", args: ["a.js"] });
    const b = hashServerConfig({ command: "node", args: ["b.js"] });
    expect(a).not.toBe(b);
  });

  it("changes when env changes (env can gate which tools a server advertises)", () => {
    const a = hashServerConfig({ command: "node", env: { MODE: "lite" } });
    const b = hashServerConfig({ command: "node", env: { MODE: "full" } });
    expect(a).not.toBe(b);
  });

  it("changes when headers change", () => {
    const a = hashServerConfig({ url: "https://x/mcp", headers: { Authorization: "a" } });
    const b = hashServerConfig({ url: "https://x/mcp", headers: { Authorization: "b" } });
    expect(a).not.toBe(b);
  });

  it("is stable regardless of env key order", () => {
    const a = hashServerConfig({ command: "node", env: { A: "1", B: "2" } });
    const b = hashServerConfig({ command: "node", env: { B: "2", A: "1" } });
    expect(a).toBe(b);
  });

  it("is identical for identical configs", () => {
    const cfg = { command: "node", args: ["x.js"], env: { K: "v" } };
    expect(hashServerConfig(cfg)).toBe(hashServerConfig({ ...cfg }));
  });
});
