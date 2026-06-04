import { describe, it, expect } from "vitest";
import { searchTools, type IndexedTool } from "../src/search.js";

const index: IndexedTool[] = [
  {
    server: "filesystem",
    tool: { name: "read_file", description: "Read the contents of a file from disk", inputSchema: {} },
  },
  {
    server: "filesystem",
    tool: { name: "write_file", description: "Write contents to a file on disk", inputSchema: {} },
  },
  {
    server: "github",
    tool: { name: "create_pull_request", description: "Open a new pull request on a repo", inputSchema: {} },
  },
];

describe("searchTools", () => {
  it("ranks an exact-name match first", () => {
    const hits = searchTools(index, "read_file");
    expect(hits[0]?.tool.name).toBe("read_file");
  });

  it("matches by description keywords", () => {
    const hits = searchTools(index, "pull request");
    expect(hits[0]?.tool.name).toBe("create_pull_request");
  });

  it("matches by server name", () => {
    const hits = searchTools(index, "github");
    expect(hits.every((h) => h.server === "github")).toBe(true);
    expect(hits.length).toBe(1);
  });

  it("respects the limit", () => {
    const hits = searchTools(index, "file", 1);
    expect(hits.length).toBe(1);
  });

  it("returns nothing for an unrelated query", () => {
    expect(searchTools(index, "kubernetes")).toHaveLength(0);
  });
});
