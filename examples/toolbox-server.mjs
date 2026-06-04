#!/usr/bin/env node
/**
 * A realistic example upstream MCP server with ~20 tools spanning filesystem,
 * git, HTTP and SQL operations — roughly the size of a real-world toolkit server.
 *
 * Its only purpose is to give `mcp-lean audit` and the demo a reproducible, honest
 * number: every tool below has a genuine JSON schema, so the token cost the audit
 * reports is the real cost those schemas would add to a model's context.
 */
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

const str = (description) => ({ type: "string", description });
const num = (description) => ({ type: "number", description });
const bool = (description) => ({ type: "boolean", description });
const obj = (properties, required = []) => ({ type: "object", properties, required });

const tools = [
  { name: "read_file", description: "Read the full contents of a file from the workspace.", inputSchema: obj({ path: str("Path to the file, relative to the workspace root.") }, ["path"]) },
  { name: "write_file", description: "Create or overwrite a file with the given contents.", inputSchema: obj({ path: str("Destination path."), contents: str("Text to write."), create_dirs: bool("Create parent directories if missing.") }, ["path", "contents"]) },
  { name: "append_file", description: "Append text to the end of an existing file.", inputSchema: obj({ path: str("File to append to."), contents: str("Text to append.") }, ["path", "contents"]) },
  { name: "delete_file", description: "Delete a file from the workspace.", inputSchema: obj({ path: str("File to delete."), recursive: bool("If a directory, delete recursively.") }, ["path"]) },
  { name: "list_directory", description: "List the entries of a directory with their types and sizes.", inputSchema: obj({ path: str("Directory to list."), glob: str("Optional glob filter, e.g. **/*.ts.") }, ["path"]) },
  { name: "move_path", description: "Move or rename a file or directory.", inputSchema: obj({ from: str("Source path."), to: str("Destination path.") }, ["from", "to"]) },
  { name: "search_files", description: "Search file contents for a regular expression and return matches with line numbers.", inputSchema: obj({ pattern: str("Regular expression to search for."), path: str("Directory to search within."), max_results: num("Maximum matches to return.") }, ["pattern"]) },
  { name: "git_status", description: "Show the working tree status (staged, unstaged, untracked).", inputSchema: obj({ path: str("Repository path.") }) },
  { name: "git_diff", description: "Show the diff of changes, optionally for a specific path or commit range.", inputSchema: obj({ path: str("Limit the diff to this path."), staged: bool("Show staged changes instead of working tree."), range: str("Commit range, e.g. main..HEAD.") }) },
  { name: "git_commit", description: "Create a commit with the staged changes and a message.", inputSchema: obj({ message: str("Commit message."), all: bool("Stage all tracked changes first.") }, ["message"]) },
  { name: "git_log", description: "Show recent commit history.", inputSchema: obj({ limit: num("Number of commits to return."), author: str("Filter by author.") }) },
  { name: "git_branch", description: "Create, list, or delete branches.", inputSchema: obj({ action: { type: "string", enum: ["list", "create", "delete"], description: "Operation to perform." }, name: str("Branch name (for create/delete).") }, ["action"]) },
  { name: "http_get", description: "Perform an HTTP GET request and return the response body and status.", inputSchema: obj({ url: str("URL to request."), headers: { type: "object", description: "Request headers.", additionalProperties: { type: "string" } } }, ["url"]) },
  { name: "http_post", description: "Perform an HTTP POST request with a JSON or text body.", inputSchema: obj({ url: str("URL to request."), body: str("Request body."), content_type: str("Content-Type header."), headers: { type: "object", additionalProperties: { type: "string" } } }, ["url"]) },
  { name: "download_file", description: "Download a remote URL to a local path.", inputSchema: obj({ url: str("Source URL."), path: str("Local destination path.") }, ["url", "path"]) },
  { name: "sql_query", description: "Run a read-only SQL query and return the rows.", inputSchema: obj({ query: str("SQL SELECT statement."), database: str("Database name or connection alias."), limit: num("Maximum rows to return.") }, ["query"]) },
  { name: "sql_execute", description: "Run an INSERT/UPDATE/DELETE statement and return rows affected.", inputSchema: obj({ statement: str("SQL statement to execute."), database: str("Database name or connection alias.") }, ["statement"]) },
  { name: "list_tables", description: "List the tables in a database with their column counts.", inputSchema: obj({ database: str("Database name or connection alias.") }) },
  { name: "describe_table", description: "Describe the columns, types and indexes of a table.", inputSchema: obj({ table: str("Table name."), database: str("Database name or connection alias.") }, ["table"]) },
  { name: "run_shell", description: "Run a shell command in the workspace and capture stdout/stderr.", inputSchema: obj({ command: str("Command line to run."), cwd: str("Working directory."), timeout_ms: num("Kill the command after this many milliseconds.") }, ["command"]) },
];

const server = new Server({ name: "toolbox", version: "1.0.0" }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
server.setRequestHandler(CallToolRequestSchema, async (req) => ({
  content: [{ type: "text", text: `[toolbox demo] ${req.params.name}(${JSON.stringify(req.params.arguments ?? {})})` }],
}));

await server.connect(new StdioServerTransport());
