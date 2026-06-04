import { describe, it, expect } from "vitest";
import { auditCatalogs, leanFacadeTokens } from "../src/audit.js";
import type { ServerCatalog } from "../src/types.js";

function catalog(toolCount: number): ServerCatalog {
  return {
    configHash: "x",
    fetchedAt: "1970-01-01T00:00:00.000Z",
    tools: Array.from({ length: toolCount }, (_, i) => ({
      name: `tool_${i}`,
      description: `Tool number ${i} that does a moderately well-described thing with several arguments`,
      inputSchema: {
        type: "object",
        properties: {
          a: { type: "string", description: "first argument" },
          b: { type: "number", description: "second argument" },
          c: { type: "boolean", description: "a flag" },
        },
        required: ["a"],
      },
    })),
  };
}

describe("auditCatalogs", () => {
  it("sums tokens across servers and reports savings", () => {
    const catalogs = new Map<string, ServerCatalog>([
      ["alpha", catalog(20)],
      ["beta", catalog(10)],
    ]);
    const res = auditCatalogs(catalogs);

    expect(res.rows).toHaveLength(2);
    expect(res.rows[0]!.server).toBe("alpha"); // sorted by tokens desc
    expect(res.fullTotal).toBeGreaterThan(res.leanTotal);
    expect(res.savedPct).toBeGreaterThan(50);
  });

  it("handles an empty catalog set without dividing by zero", () => {
    const res = auditCatalogs(new Map());
    expect(res.fullTotal).toBe(0);
    expect(res.savedPct).toBe(0);
  });
});

describe("leanFacadeTokens", () => {
  it("is small and fixed", () => {
    const t = leanFacadeTokens();
    expect(t).toBeGreaterThan(0);
    expect(t).toBeLessThan(800);
  });
});
