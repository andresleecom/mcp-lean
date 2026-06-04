import { describe, it, expect } from "vitest";
import { estimateTokens, estimateJsonTokens, formatTokens } from "../src/tokens.js";

describe("estimateTokens", () => {
  it("returns 0 for empty input", () => {
    expect(estimateTokens("")).toBe(0);
  });

  it("grows with text length", () => {
    const short = estimateTokens("hello");
    const long = estimateTokens("hello world this is a much longer sentence with more tokens");
    expect(long).toBeGreaterThan(short);
  });

  it("is in a sane ballpark for prose (~4 chars/token)", () => {
    const text = "The quick brown fox jumps over the lazy dog.";
    const est = estimateTokens(text);
    // Real tokenizers land ~10-12 here; heuristic should be within a reasonable band.
    expect(est).toBeGreaterThan(6);
    expect(est).toBeLessThan(20);
  });
});

describe("estimateJsonTokens", () => {
  it("counts the serialized form", () => {
    const obj = { name: "read_file", description: "Read a file from disk" };
    expect(estimateJsonTokens(obj)).toBeGreaterThan(0);
  });
});

describe("formatTokens", () => {
  it("formats small numbers as-is", () => {
    expect(formatTokens(42)).toBe("42");
    expect(formatTokens(999)).toBe("999");
  });
  it("formats thousands with a k suffix", () => {
    expect(formatTokens(1500)).toBe("1.5k");
    expect(formatTokens(67000)).toBe("67.0k");
  });
});
