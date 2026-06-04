import type { UpstreamTool } from "./types.js";

/** A search hit: an upstream tool plus the server it lives on and a relevance score. */
export interface SearchHit {
  server: string;
  tool: UpstreamTool;
  score: number;
}

/** A flattened (server, tool) pair to search over. */
export interface IndexedTool {
  server: string;
  tool: UpstreamTool;
}

function tokenize(s: string): string[] {
  return s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * Score one tool against a set of query terms.
 *
 * Scoring is intentionally simple and dependency-free — substring and term overlap
 * over the tool's name, server name, and description, with names weighted higher.
 * Good enough to surface the right handful of tools for an agent to then `load`.
 */
function scoreTool(queryTerms: string[], server: string, tool: UpstreamTool): number {
  if (queryTerms.length === 0) return 1; // empty query -> everything matches equally

  const name = tool.name.toLowerCase();
  const desc = (tool.description ?? "").toLowerCase();
  const srv = server.toLowerCase();
  const nameTerms = new Set([...tokenize(tool.name), ...tokenize(server)]);
  const descTerms = new Set(tokenize(desc));

  let score = 0;
  for (const term of queryTerms) {
    if (name === term) score += 12;
    else if (name.includes(term)) score += 6;
    if (nameTerms.has(term)) score += 4;
    if (srv.includes(term)) score += 3;
    if (descTerms.has(term)) score += 2;
    else if (desc.includes(term)) score += 1;
  }
  return score;
}

/**
 * Rank tools by relevance to a free-text query.
 * Returns hits with score > 0, highest first, capped at {@link limit}.
 */
export function searchTools(
  index: IndexedTool[],
  query: string,
  limit = 10,
): SearchHit[] {
  const terms = tokenize(query);
  const hits: SearchHit[] = [];
  for (const { server, tool } of index) {
    const score = scoreTool(terms, server, tool);
    if (score > 0) hits.push({ server, tool, score });
  }
  hits.sort((a, b) => b.score - a.score || a.tool.name.localeCompare(b.tool.name));
  return hits.slice(0, Math.max(0, limit));
}
