import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  target: "node18",
  outDir: "dist",
  clean: true,
  sourcemap: true,
  // mcp-lean is a CLI; keep the SDK external so it is resolved from node_modules.
  external: ["@modelcontextprotocol/sdk"],
  banner: {
    js: "#!/usr/bin/env node",
  },
});
