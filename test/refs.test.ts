import { describe, it, expect } from "vitest";
import { parseRef, exposedName, isWildcard, NAME_SEP } from "../src/refs.js";

describe("parseRef", () => {
  it("parses server/tool", () => {
    expect(parseRef("filesystem/read_file")).toEqual({ server: "filesystem", tool: "read_file" });
  });

  it("parses a wildcard", () => {
    const ref = parseRef("github/*");
    expect(ref).toEqual({ server: "github", tool: "*" });
    expect(isWildcard(ref as any)).toBe(true);
  });

  it("parses the exposed server__tool form", () => {
    expect(parseRef("filesystem__read_file")).toEqual({ server: "filesystem", tool: "read_file" });
  });

  it("keeps later separators in the tool name (slash form)", () => {
    expect(parseRef("srv/a/b")).toEqual({ server: "srv", tool: "a/b" });
  });

  it("rejects a bare tool name as ambiguous", () => {
    const res = parseRef("read_file");
    expect("error" in res).toBe(true);
  });

  it("rejects empty input", () => {
    expect("error" in parseRef("   ")).toBe(true);
  });
});

describe("exposedName", () => {
  it("joins server and tool with the separator", () => {
    expect(exposedName({ server: "fs", tool: "read" })).toBe(`fs${NAME_SEP}read`);
  });
});
