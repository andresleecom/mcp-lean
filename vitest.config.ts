import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    // The integration test spawns a real node subprocess; give it room on cold CI.
    testTimeout: 20000,
    hookTimeout: 20000,
  },
});
