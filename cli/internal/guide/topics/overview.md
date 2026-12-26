# nod — Human-in-the-loop Decision Queue for AI Agents

`nod` lets coding agents ask structured questions (async or blocking), lets you
answer them from a web UI/PWA or CLI, and delivers answers back over WebSocket
with optional shell hooks (`on_pin`, `on_wake`).

## 2-Line Setup

  export NOD_URL="https://nod.example.com"
  nod doctor

Or persist configuration in `~/.config/nod/config.jsonc`:

  nod config init
  nod doctor

## Common Commands

  nod ask "Ship v1 now?" --options "Ship now::Cut tag,Wait::Hold for QA" --recommended 1
  nod list                 # pending decisions (compact TSV when piped)
  nod get <id>             # full question, options, diff, and answer
  nod answer <id> --choice A --pin --ttl 7d
  nod snooze <id> --minutes 15

## Output Modes

  TTY       Human-readable output with next-command footers
  Piped     Compact single-line / TSV output (head+tail bounded)
  --json    Full structured JSON
  --full    Disable head+tail line truncation

## Offline Guides

  nod guide overview   (this page)
  nod guide ask        creating decisions and waiting for answers
  nod guide mcp        running the stdio MCP server
  nod guide bridge     running the local host bridge daemon & hooks
  nod guide config     JSONC config fields and schema
  nod guide auth       Bearer tokens and Cloudflare Access headers
