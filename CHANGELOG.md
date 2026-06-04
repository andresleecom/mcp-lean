# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/), and this project adheres to
[Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-06-04

### Added
- Initial release.
- Lazy-loading MCP meta-proxy: a fixed 5-tool facade (`search_tools`, `list_tools`,
  `load_tools`, `unload_tools`, `describe_tool`) in front of any number of upstream
  MCP servers.
- On-demand tool activation with dynamic `tools/list_changed` notifications and a
  lenient direct-call fallback for clients that don't refetch.
- Support for stdio and HTTP/SSE upstream transports.
- On-disk catalog cache so discovery needs no live connections and servers are only
  spawned when a tool is loaded or called.
- Named **profiles** to scope which servers are eligible.
- `mcp-lean audit` to measure startup token savings, with honest handling of small
  setups.
- `mcp-lean init` (imports an existing `.mcp.json` / `claude_desktop_config.json`) and
  `mcp-lean refresh`.
- Test suite including an end-to-end proxy test over a real stdio upstream server.
