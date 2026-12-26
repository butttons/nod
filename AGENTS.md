# AGENTS.md

Repository guide for AI coding agents and contributors working in `nod`.

## Overview

`nod` is a standalone human-in-the-loop Decision Inbox for AI agents combining a Cloudflare Worker + SQLite Durable Object backend (`worker/`), a mobile-first React/Vite PWA (`web/`), and a Go CLI / MCP server / host bridge (`cli/`).

## Directory Layout

| Path | Responsibility |
| --- | --- |
| `worker/src/index.ts` | Worker entrypoint, routing for `/v1/*` and `/.well-known/*`, static asset fallback (`ASSETS`). |
| `worker/src/hub.ts` | `NodHub` Durable Object (SQLite storage, WebSocket Hibernation API, decision lifecycle, real-time broadcast). |
| `worker/src/auth.ts` | Cloudflare Access JWT (optional JWKS RS256), Access Service Token, Bearer token, and `DEV_BYPASS_AUTH` checks. |
| `worker/src/push.ts` | Web Push (VAPID) notification delivery. |
| `worker/src/diff.ts` | Diff parsing/formatting helpers. |
| `worker/src/types.ts` | Shared Worker types and API contracts. |
| `worker/test/` | Vitest unit tests (`auth.test.ts`, `hub.test.ts`). |
| `web/src/` | React 19 + TypeScript + Vite PWA (mobile `<960px` view and 3-pane desktop `>=960px` cockpit). |
| `web/public/` | Web app manifest (`manifest.webmanifest`), icon, and Service Worker (`sw.js`). |
| `cli/cmd/nod/` | CLI entrypoint dispatching all subcommands. |
| `cli/internal/api/` | HTTP/WebSocket client for the `nod` hub. |
| `cli/internal/bridge/` | Local host bridge daemon executing generic `hooks.on_pin` and `hooks.on_wake`. |
| `cli/internal/config/` | JSONC config loader (`~/.config/nod/config.jsonc`), defaults, and schema. |
| `cli/internal/detect/` | Auto-detection for hostname, git repo, branch, and `NOD_*` lineage env vars. |
| `cli/internal/guide/` | Embedded offline guides served by `nod guide [topic]`. |
| `cli/internal/mcp/` | Stdio JSON-RPC 2.0 MCP server (`nod_ask`, `nod_list`, `nod_status`, `nod_log`). |
| `cli/internal/output/` | Compact piped TSV, bounded head+tail, `--json`, and self-teaching error helpers. |

## Hard Rules

1. **100% generic & zero PII:** Never commit personal domains, emails, usernames, company/org names, absolute home paths, personal hostnames, private repo names, or secrets. Use generic placeholders (`nod.example.com`, `admin@example.com`, `yourteam.cloudflareaccess.com`) in configs, docs, and tests.
2. **Never commit secrets or dev vars:** Never commit `.dev.vars`, VAPID private keys, API tokens, or Access service tokens. Keep `"DEV_BYPASS_AUTH": "false"` in `worker/wrangler.jsonc`.
3. **Always use explicit deploy script:** Never run bare `pnpm deploy` — use `pnpm run deploy` from `worker/`.
4. **Agent-ergonomic CLI contract:** Preserve compact piped output when `!isatty(stdout)`, `--json`, `--full`, offline `nod guide [topic]`, and `nod doctor`.
5. **No unapproved git mutations:** Never commit, push, tag, or merge unless explicitly requested.

## Test, Typecheck & Build Commands

```sh
# Worker
cd worker && pnpm exec tsc --noEmit && pnpm test

# Web PWA (outputs web/dist, served by worker/wrangler.jsonc assets)
cd web && pnpm exec tsc --noEmit && pnpm build

# Go CLI
cd cli && go vet ./... && go test -race ./... && go build -o ../bin/nod ./cmd/nod
```

## Release Conventions

- Semantic version tags (`vX.Y.Z`) matching release artifacts for the Go CLI (`nod_<os>_<arch>.tar.gz` for `darwin`/`linux`, `amd64`/`arm64`).
- Keep `README.md`, `cli/internal/guide/`, and `worker/.dev.vars.example` in sync with any new flags, hooks, or environment variables.
