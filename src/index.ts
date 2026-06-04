import { run } from "./cli.js";

run()
  .then((code) => {
    // `serve` keeps the event loop alive via the stdio transport; other commands
    // finish and we exit with their code.
    if (code !== 0) process.exit(code);
  })
  .catch((err) => {
    process.stderr.write(`[mcp-lean] fatal: ${(err as Error).stack ?? err}\n`);
    process.exit(1);
  });
