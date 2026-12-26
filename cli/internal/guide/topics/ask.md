# nod ask — Ask a Human a Decision

## Usage

  nod ask "<question>" [flags]

## Common Flags

  --options "A,B,C"     Comma-separated choices; supports "Label::Description"
                        Keys are auto-assigned A, B, C, ...
  --recommended <n>     1-based index of the recommended option
  --kind <kind>         choice | multi | approval | freeform (default: choice)
  --blocking            Mark priority as "blocking" (default: "async")
  --wait                Block until answered (WebSocket + polling fallback)
  --timeout <dur>       Timeout for --wait (e.g. 5m, 30s; default: 10m)
  --summary <text>      Short context summary
  --diff <path>         Attach diff from file path, or "-" to read stdin
  --link <url>          Attach a reference link (repeatable)
  --no-wake             Do not trigger hooks.on_wake on answer
  --json                Emit full JSON decision object

## Auto-detected Metadata

  host                  config "host" / NOD_HOST / os.Hostname()
  repo, branch          git remote "origin" slug + current branch
  agentId, title,       NOD_AGENT_ID, NOD_AGENT_TITLE, NOD_SERVER_ID,
  parent, lineage       NOD_PARENT_AGENT_ID, NOD_LINEAGE (comma-separated)

## Examples

  # Async choice with descriptions
  nod ask "Which cache backend?" \
    --options "KV::Low latency,D1::Strongly consistent" \
    --recommended 1 \
    --summary "Session store for auth worker"

  # Blocking approval waiting up to 5m with diff from stdin
  git diff | nod ask "Approve this migration?" \
    --kind approval --options "Approve,Reject" --blocking --wait --timeout 5m --diff -
