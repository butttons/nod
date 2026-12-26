# nod mcp — Stdio MCP Server

Runs a newline-delimited JSON-RPC 2.0 MCP server on stdin/stdout.
All diagnostic logs go strictly to stderr so stdout stays protocol-clean.

## Exposed Tools

  nod_ask      Create a decision card (supports optional wait: true)
  nod_list     List pending/recent decisions with optional filters
  nod_status   Get status and answer for a specific decision ID
  nod_log      List answered decisions

## Push Notifications

While running, `nod mcp` keeps a background WebSocket connection open to
`/v1/ws` (with auto-reconnect). When a `decision.answered` event arrives, it
emits an MCP notification:

  {
    "jsonrpc": "2.0",
    "method": "notifications/message",
    "params": { "level": "info", "logger": "nod", "data": { ... } }
  }

## Example MCP Client Entry

  {
    "mcpServers": {
      "nod": {
        "command": "nod",
        "args": ["mcp"]
      }
    }
  }
