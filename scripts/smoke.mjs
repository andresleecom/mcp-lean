// Throwaway smoke test: spawn the real built binary over stdio and exercise it.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const transport = new StdioClientTransport({
  command: "node",
  args: ["dist/index.js", "serve", "--config", "examples/mcp-lean.config.json"],
});
const client = new Client({ name: "smoke", version: "0" });
await client.connect(transport);

const before = (await client.listTools()).tools.map((t) => t.name);
console.log("facade tools:", before.join(", "));

const search = await client.callTool({ name: "search_tools", arguments: { query: "commit changes git" } });
console.log("\nsearch 'commit changes git':\n" + search.content[0].text.split("\n").slice(0, 4).join("\n"));

await client.callTool({ name: "load_tools", arguments: { tools: ["toolbox/git_commit"] } });
const after = (await client.listTools()).tools.map((t) => t.name);
console.log("\nafter load, tool present:", after.includes("toolbox__git_commit"));

const call = await client.callTool({ name: "toolbox__git_commit", arguments: { message: "hello" } });
console.log("proxied call result:", call.content[0].text);

await client.close();
console.log("\nSMOKE OK");
process.exit(0);
