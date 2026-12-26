# Contributing to nod

Thank you for contributing to `nod`.

## Development Setup

Prerequisites:

- Node.js + `pnpm` (for `worker/` and `web/`)
- Go `1.24+` (for `cli/`)

```sh
git clone https://github.com/butttons/nod.git
cd nod
```

### 1. Worker (`worker/`)

```sh
cd worker
cp .dev.vars.example .dev.vars   # sets DEV_BYPASS_AUTH=true for local dev only
pnpm install
pnpm dev                         # http://127.0.0.1:8787
```

### 2. Web PWA (`web/`)

```sh
cd web
pnpm install
pnpm dev                         # Vite dev server proxying /v1 and /.well-known -> :8787
```

Append `?demo=1` in the browser to preview sample decisions without seeding the Durable Object.

### 3. Go CLI / MCP / Bridge (`cli/`)

```sh
cd cli
go build -o ../bin/nod ./cmd/nod
export NOD_URL=http://127.0.0.1:8787
../bin/nod doctor
```

## Running Tests & Checks

Run all checks for the packages you touch before opening a pull request:

```sh
# Worker typecheck + Vitest suite
cd worker && pnpm exec tsc --noEmit && pnpm test

# Web typecheck + production bundle
cd web && pnpm exec tsc --noEmit && pnpm build

# Go CLI vet + race-enabled tests + build
cd cli && go vet ./... && go test -race ./... && go build -o ../bin/nod ./cmd/nod
```

## Pull Request Expectations

- Keep changes focused and minimal; reuse existing modules and styles.
- Zero personal domains, emails, company names, absolute home paths, personal hostnames, or secrets in code, configs, fixtures, or docs.
- Never commit `.dev.vars` or change `"DEV_BYPASS_AUTH": "false"` in `worker/wrangler.jsonc`.
- If you add or change CLI commands, flags, config keys, or hooks, update `README.md` and `cli/internal/guide/` together.
- Verify relevant checks (`pnpm test`, `pnpm build`, `go test -race ./...`) pass cleanly.

## Reporting Issues

When opening an issue, include:

- Component affected (`worker`, `web`, or `cli`) and `nod version` if relevant
- Redacted config / command snippet (never include tokens, Access secrets, or VAPID private keys)
- Steps to reproduce and expected vs. actual behavior
