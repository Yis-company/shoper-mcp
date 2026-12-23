# shoper-mcp

Local MCP server for the Shoper REST API. Requires Node.js 26 or newer. Run `shoper-mcp` over standard input and output with `SHOPER_URL` set to the HTTPS store origin and `SHOPER_TOKEN` set to a private bearer token. Start with read-only scopes. The tool can modify or delete store data if the token allows it.

See the [setup guide](https://github.com/Yis-company/shoper-mcp#setup) for client configuration and examples. Verify individual bulk results before repeating changes. Live bulk verification remains blocked by an upstream error.
