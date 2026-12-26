<p align="left">
  <img src="assets/icon.svg" alt="nod icon" width="72" height="72" />
</p>

# nod

[![Release](https://img.shields.io/github/v/release/butttons/nod?style=flat-square)](https://github.com/butttons/nod/releases/latest)
[![Go](https://img.shields.io/badge/Go-1.24+-00ADD8?style=flat-square&logo=go&logoColor=white)](cli/go.mod)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers%20%2B%20DO-F38020?style=flat-square&logo=cloudflare&logoColor=white)](worker/wrangler.jsonc)
[![License](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)

Standalone human-in-the-loop **Decision Inbox** for AI agents — mobile-first PWA, dense 3-pane desktop cockpit, single Cloudflare Worker + Durable Object backend, and Go CLI / MCP server / host bridge.

Agents ask structured questions from any machine (`nod ask` or `nod_ask`); humans answer in one tap on mobile (`<960px`) or via keyboard (`J`/`K`, `1`/`2`/`3`, `Cmd+Enter`) in the desktop cockpit (`>=960px`). Answers stream back over WebSockets in milliseconds, with optional shell hooks (`on_pin`, `on_wake`) to persist decisions or wake idle agents.

## Why nod

- **Never babysit agent prompts in a terminal:** Route blocking and async questions across laptops, servers, and background agents into one unified queue.
- **Fast on phone and desktop:** One-thumb mobile PWA with Web Push (VAPID) notifications for answering on the move, paired with a dense 3-pane desktop cockpit for reviewing diffs, lineage, and history.
- **Zero-database self-hosting:** Runs on a single Cloudflare Worker backed by a SQLite Durable Object with WebSocket Hibernation API and static PWA assets — no Postgres, Redis, or separate frontend host needed.
- **Harness-agnostic:** Works with Claude Code, Antigravity, Pi, Cursor, or any script via stdio MCP (`nod mcp`), CLI (`nod ask`), or the local host bridge (`nod bridge`).

## Quickstart

```sh
export NOD_URL=http://127.0.0.1:8787
nod ask "Deploy canary to staging?" --options "Approve,Hold" --recommended 1 --blocking --wait
```

## Installation

### Pre-built CLI binaries (GitHub Releases)

```sh
os=$(uname -s | tr 'A-Z' 'a-z')                          # darwin or linux
arch=$(uname -m | sed 's/x86_64/amd64/; s/aarch64/arm64/')
curl -fsSLO "https://github.com/butttons/nod/releases/latest/download/nod_${os}_${arch}.tar.gz"

mkdir -p ~/.local/bin
tar -xzf "nod_${os}_${arch}.tar.gz" nod
install -m 0755 nod ~/.local/bin/nod
export PATH="$HOME/.local/bin:$PATH"          # add to ~/.zshrc or ~/.bashrc
nod version
```

### Build CLI from source

Requires Go `1.24+`:

```sh
git clone https://github.com/butttons/nod.git
cd nod/cli
go install ./cmd/nod
# or build locally: go build -o ../bin/nod ./cmd/nod
nod version
```

## Self-Hosting on Cloudflare Workers

`nod` deploys as a single Worker that hosts both the Durable Object API/WebSocket hub and the built React PWA from `web/dist`.

### 1. Build the PWA assets

```sh
cd web
pnpm install
pnpm build
```

### 2. Configure `worker/wrangler.jsonc`

Uncomment and set your custom domain route in [`worker/wrangler.jsonc`](worker/wrangler.jsonc) if desired, keeping `"DEV_BYPASS_AUTH": "false"` in production:

```jsonc
"routes": [{ "pattern": "nod.example.com", "custom_domain": true }]
```

### 3. Set secrets

```sh
cd ../worker
pnpm install

# Bearer token for agent CLI / MCP / bridge calls
pnpm exec wrangler secret put NOD_API_TOKEN

# Optional: Cloudflare Access JWT verification for the human UI
pnpm exec wrangler secret put CF_ACCESS_TEAM_DOMAIN   # e.g. yourteam.cloudflareaccess.com
pnpm exec wrangler secret put CF_ACCESS_AUD

# Optional: Web Push (VAPID) keys for mobile PWA notifications
# Generate an EC P-256 keypair, then store:
pnpm exec wrangler secret put VAPID_PUBLIC_KEY
pnpm exec wrangler secret put VAPID_PRIVATE_KEY
pnpm exec wrangler secret put VAPID_SUBJECT           # e.g. mailto:admin@example.com
```

### 4. Deploy

```sh
pnpm run deploy
```

### 5. Protect the UI with Cloudflare Access (recommended)

1. In Cloudflare Zero Trust, create a self-hosted **Access Application** covering your `nod` hostname (e.g. `nod.example.com`) with an Allow policy for your account/email.
2. Create a **Service Token** in Zero Trust if you want CLI/MCP/bridge requests to authenticate through Access in addition to `NOD_API_TOKEN`.
3. Add `CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD` as Worker secrets so the Worker verifies `Cf-Access-Jwt-Assertion` RS256 signatures against your team's JWKS.

### Auth Model

| Surface | Mechanism |
| --- | --- |
| Human UI / PWA | Cloudflare Access (`Cf-Access-Jwt-Assertion`, optional JWKS RS256 verification via `CF_ACCESS_TEAM_DOMAIN` + `CF_ACCESS_AUD`) |
| Agent CLI / MCP / Bridge | `Authorization: Bearer <NOD_API_TOKEN>` and/or Cloudflare Access Service Token (`CF-Access-Client-Id` + `CF-Access-Client-Secret`) |
| Local dev | `DEV_BYPASS_AUTH=true` in `worker/.dev.vars` (never commit `.dev.vars`) |

## Configuration (`~/.config/nod/config.jsonc`)

Initialize a config file with `nod config init` (or pass `--config <path>`). Only `url` is required:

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

`nod ask` auto-detects hostname, git repo, and git branch, plus optional lineage metadata via:

- `NOD_AGENT_ID`
- `NOD_PARENT_AGENT_ID`
- `NOD_AGENT_TITLE`
- `NOD_SERVER_ID`
- `NOD_LINEAGE` (comma-separated labels)

## MCP Server Setup

`nod mcp` speaks JSON-RPC 2.0 MCP over stdio. Add it to Claude Code, Antigravity, Pi, Cursor, or any MCP-compatible client:

```json
{
  "mcpServers": {
    "nod": {
      "command": "nod",
      "args": ["mcp"],
      "env": {
        "NOD_URL": "https://nod.example.com"
      }
    }
  }
}
```

Exposed tools: `nod_ask`, `nod_list`, `nod_status`, `nod_log`.

> Tip: If `~/.config/nod/config.jsonc` already configures `url` and auth tokens, you can omit the `env` block.

## CLI & Bridge Reference

```text
nod ask <question> [flags]   Create a decision card (optional --wait)
nod list [flags]             List decisions (compact TSV when piped, --json for full JSON)
nod get <id> [flags]         Show full decision details, diff, and answer
nod answer <id> [flags]      Answer a decision (--choice, --freeform, --pin, --ttl)
nod snooze <id> [flags]      Snooze a decision (--minutes, default 15)
nod doctor [--json]          Fast <1s preflight check (config, env, binaries, health)
nod guide [topic]            Offline embedded cheat sheets (overview, ask, mcp, bridge, config, auth)
nod config <init|path|schema> Manage ~/.config/nod/config.jsonc
nod mcp                      Run stdio JSON-RPC 2.0 MCP server
nod bridge [flags]           Run local host bridge daemon (executes on_pin / on_wake hooks)
nod version                  Print version, commit, and Go version
```

Common flags:

- `nod ask`: `--options "A,B"` (supports `Label::Description`), `--recommended N` (1-based), `--kind choice|multi|approval|freeform`, `--blocking`, `--wait`, `--timeout 10m`, `--summary`, `--diff <path|->`, `--link <url>`, `--no-wake`, `--json`
- `nod list`: `--status`, `--host`, `--repo`, `--priority`, `--q`, `--limit`, `--full`, `--json`
- `nod answer`: `--choice <key>` (repeatable), `--freeform <text>`, `--pin`, `--ttl <dur>` (default `forever`), `--json`
- `nod bridge`: `--dry-run` (log rendered hook commands without executing), `--heartbeat-interval 1m` (`0` to disable)

Output modes: TTY shows human-readable output with next-command footers; piped stdout defaults to compact single-line / TSV output with head+tail bounding (`--full` disables truncation, `--json` outputs structured JSON).

## Architecture

| Directory | Stack | Responsibility |
| --- | --- | --- |
| [`worker/`](worker/) | Cloudflare Worker + Durable Object (SQLite + WebSocket Hibernation) | Single-Worker backend & static PWA host, REST API, real-time WS broadcast, Cloudflare Access + Bearer auth, Web Push (VAPID) |
| [`web/`](web/) | React 19 + TypeScript + Vite PWA | Mobile 1-thumb Inbox / Detail / Log (`<960px`) and dense 3-pane Desktop Cockpit (`>=960px`) with installable PWA & Service Worker |
| [`cli/`](cli/) | Go (`github.com/butttons/nod`) | Agent-ergonomic CLI, stdio MCP server (`nod mcp`), and local host bridge (`nod bridge`) |

## Local Development

```sh
# 1. Worker backend (http://127.0.0.1:8787)
cd worker && cp .dev.vars.example .dev.vars && pnpm install && pnpm dev

# 2. Web PWA (proxies /v1 and /.well-known -> :8787; append ?demo=1 for sample data)
cd web && pnpm install && pnpm dev

# 3. Go CLI
cd cli && go build -o ../bin/nod ./cmd/nod && NOD_URL=http://127.0.0.1:8787 ../bin/nod doctor
```

## Development Checks

```sh
cd worker && pnpm exec tsc --noEmit && pnpm test
cd web && pnpm exec tsc --noEmit && pnpm build
cd cli && go vet ./... && go test -race ./... && go build -o ../bin/nod ./cmd/nod
```

See [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md) for contributor guidelines and repository conventions.

## License

[MIT](LICENSE)
