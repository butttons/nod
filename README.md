<p align="center">
  <img src="assets/icon.svg" width="72" height="72" alt="nod icon" />
</p>

# nod

Phone-first + information-dense desktop **Decision Inbox** for coding agents.

Agents ask structured questions from any machine via CLI or MCP (`nod ask` / `nod_ask`); humans answer in one tap on mobile or via keyboard (`J`/`K`, `1`/`2`/`3`, `⌘↵`) in the desktop 3-pane cockpit. Answers stream back over WebSockets in milliseconds, with optional shell hooks to persist pinned decisions or wake idle agents.

## Quickstart (2 lines)

```bash
export NOD_URL=http://127.0.0.1:8787
nod ask "Deploy canary to staging?" --options "Approve,Hold" --recommended 1 --blocking --wait
```

## Architecture

| Directory | Stack | Purpose |
|---|---|---|
| [`worker/`](worker/) | Cloudflare Worker + Durable Object (SQLite + WebSocket Hibernation API) | Single-Worker backend + static PWA host, REST API, real-time WS broadcast, Cloudflare Access + Bearer auth, Web Push (VAPID) |
| [`web/`](web/) | React + TypeScript + Vite PWA | Mobile 1-thumb Inbox / Detail / Log (`<960px`) and dense 3-pane Desktop Cockpit (`>=960px`) with installable PWA + Service Worker |
| [`cli/`](cli/) | Go (`github.com/butttons/nod`) | Agent-ergonomic CLI (`ask`, `list`, `get`, `answer`, `snooze`, `doctor`, `guide`), stdio MCP server (`nod mcp`), and host bridge (`nod bridge`) |

## Local Development

### 1. Backend (`worker/`)

```bash
cd worker
cp .dev.vars.example .dev.vars   # sets DEV_BYPASS_AUTH=true
pnpm install
pnpm dev                         # http://127.0.0.1:8787
```

### 2. Frontend (`web/`)

```bash
cd web
pnpm install
pnpm dev                         # Vite dev server proxying /v1 and /.well-known -> :8787
```

Append `?demo=1` in the browser to preview populated sample data without seeding decisions.

### 3. CLI / MCP / Bridge (`cli/`)

```bash
cd cli
go build -o ../bin/nod ./cmd/nod

export NOD_URL=http://127.0.0.1:8787
../bin/nod doctor
../bin/nod guide

# Run stdio MCP server (exposes nod_ask, nod_list, nod_status, nod_log)
../bin/nod mcp

# Run host bridge (executes optional hooks.on_pin and hooks.on_wake on decision.answered)
../bin/nod bridge
```

## Configuration (`~/.config/nod/config.jsonc`)

Only `url` is required for standalone use. All other fields and hooks are optional:

```jsonc
{
  // Hub base URL (env: NOD_URL)
  "url": "https://nod.example.com",

  // Optional auth
  "api_token": "",
  "cf_access_client_id": "",
  "cf_access_client_secret": "",

  // Optional host override (defaults to os.Hostname())
  "host": "",

  // Optional shell hooks executed by `nod bridge` when a decision is answered
  "hooks": {
    // Available placeholders: {{summary}}, {{ttl}}, {{decision_id}}, {{choice}}, {{question}}, {{freeform}}
    // "on_pin": "my-memory-tool pin --ttl {{ttl}} {{summary}}",

    // Available placeholders: {{server_id}}, {{agent_id}}, {{decision_id}}, {{answer}}, {{host}}
    // "on_wake": "my-agent-runner wake --agent {{agent_id}} --message {{answer}}"
  }
}
```

### Agent Lineage Environment Variables

`nod ask` auto-detects `hostname`, `git` repo, and `git` branch, plus optional lineage metadata via:
- `NOD_AGENT_ID`
- `NOD_PARENT_AGENT_ID`
- `NOD_AGENT_TITLE`
- `NOD_SERVER_ID`
- `NOD_LINEAGE` (comma-separated lineage labels)

## Testing & Build

```bash
# Worker unit tests & typecheck
cd worker && pnpm exec tsc --noEmit && pnpm test

# Web typecheck & production bundle (served by worker/wrangler.jsonc assets)
cd web && pnpm exec tsc --noEmit && pnpm build

# Go CLI vet, race tests & binary build
cd cli && go vet ./... && go test -race ./... && go build -o ../bin/nod ./cmd/nod
```

## Auth Model

- **Human UI**: Cloudflare Access (`Cf-Access-Jwt-Assertion`, with optional JWKS RS256 verification via `CF_ACCESS_TEAM_DOMAIN` + `CF_ACCESS_AUD`).
- **Agent CLI / MCP / Bridge**: Cloudflare Access Service Token (`CF-Access-Client-Id` + `CF-Access-Client-Secret`) and/or `Authorization: Bearer <NOD_API_TOKEN>`.
- **Local dev**: `DEV_BYPASS_AUTH=true` bypasses auth checks locally.
