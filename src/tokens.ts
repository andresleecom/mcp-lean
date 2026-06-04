/**
 * Lightweight, dependency-free token estimation.
 *
 * We deliberately avoid bundling a tokenizer (tiktoken et al. pull in WASM/native
 * binaries) because mcp-lean is meant to stay tiny. Instead we use a heuristic that
 * is close enough for *relative* comparisons — which is all the audit needs.
 *
 * The heuristic mixes the two classic approximations:
 *   - ~4 characters per token (English-ish prose / JSON)
 *   - ~0.75 tokens per whitespace-delimited word
 * and averages them, which tracks real BPE tokenizers reasonably well for the
 * JSON tool-schema text we care about (typically within ~10-15%).
 */

/** Estimate the number of tokens in a string. */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  const chars = text.length;
  const words = text.trim().split(/\s+/).length;
  const byChars = chars / 4;
  const byWords = words / 0.75;
  return Math.ceil((byChars + byWords) / 2);
}

/**
 * Estimate the tokens a value contributes once serialized to JSON — i.e. roughly
 * what it costs to inject into a model's context as part of a tools list.
 */
export function estimateJsonTokens(value: unknown): number {
  return estimateTokens(JSON.stringify(value) ?? "");
}

/** Format a token count compactly (e.g. 1234 -> "1.2k"). */
export function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  return `${(n / 1000).toFixed(1)}k`;
}
