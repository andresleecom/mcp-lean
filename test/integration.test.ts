import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { UpstreamManager } from "../src/upstream.js";
import { LeanServer } from "../src/server.js";

const echoPath = fileURLToPath(new URL("../examples/echo-server.mjs", import.meta.url));

function textOf(result: any): string {
  return (result.content ?? []).map((c: any) => c.text ?? "").join("");
}

describe("end-to-end proxy through a real stdio upstream", () => {
  let manager: UpstreamManager;
  let client: Client;

  beforeAll(async () => {
    manager = new UpstreamManager({ echo: { command: "node", args: [echoPath] } });
    const lean = new LeanServer(manager);
    await lean.init();

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await lean.server.connect(serverTransport);
    client = new Client({ name: "test-client", version: "0.0.0" });
    await client.connect(clientTransport);
  });

  afterAll(async () => {
    await client?.close();
    await manager?.closeAll();
  });

  it("exposes only facade tools before anything is loaded", async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    expect(names).toContain("search_tools");
    expect(names).toContain("load_tools");
    expect(names).not.toContain("echo__echo");
  });

  it("search_tools finds an upstream tool without exposing its schema", async () => {
    const res = await client.callTool({ name: "search_tools", arguments: { query: "echo text" } });
    expect(textOf(res)).toContain("echo/echo");
  });

  it("search_tools treats limit:0 as the default instead of returning nothing", async () => {
    const res = await client.callTool({ name: "search_tools", arguments: { query: "echo", limit: 0 } });
    expect(textOf(res)).toContain("echo/echo");
  });

  it("describe_tool rejects a wildcard ref", async () => {
    const res = await client.callTool({ name: "describe_tool", arguments: { tool: "echo/*" } });
    expect((res as any).isError).toBe(true);
    expect(textOf(res)).toContain("not a wildcard");
  });

  it("load_tools activates a tool so it becomes first-class", async () => {
    await client.callTool({ name: "load_tools", arguments: { tools: ["echo/echo"] } });
    const { tools } = await client.listTools();
    const echoTool = tools.find((t) => t.name === "echo__echo");
    expect(echoTool).toBeDefined();
    expect((echoTool!.inputSchema as any).properties.text).toBeDefined();
  });

  it("routes a call on a loaded tool to the upstream server", async () => {
    const res = await client.callTool({ name: "echo__echo", arguments: { text: "hello-proxy" } });
    expect(textOf(res)).toBe("hello-proxy");
  });

  it("re-loading an already-active tool is success, not an error", async () => {
    const res = await client.callTool({ name: "load_tools", arguments: { tools: ["echo/echo"] } });
    expect((res as any).isError).toBeFalsy();
    expect(textOf(res)).toContain("Already active");
  });

  it("allows calling a known tool directly even without load_tools (lenient)", async () => {
    const res = await client.callTool({ name: "echo__add", arguments: { a: 2, b: 3 } });
    expect(textOf(res)).toBe("5");
  });

  it("unload_tools removes a tool from the exposed list", async () => {
    await client.callTool({ name: "unload_tools", arguments: { tools: ["echo/echo"] } });
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).not.toContain("echo__echo");
  });

  it("reports a clear error for an unknown tool", async () => {
    const res = await client.callTool({ name: "echo__does_not_exist", arguments: {} });
    expect((res as any).isError).toBe(true);
    expect(textOf(res)).toContain("Unknown tool");
  });
});
