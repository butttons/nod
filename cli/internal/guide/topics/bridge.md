# nod bridge — Local Host Bridge Daemon

Subscribes to `/v1/ws` (with auto-reconnect) and executes optional configured
shell command hooks when a human answers a decision.

## Usage

  nod bridge [--dry-run] [--heartbeat-interval 60s]

## Optional Hooks (`~/.config/nod/config.jsonc`)

All placeholder values are POSIX shell-escaped before executing via `sh -c`.
If a hook is empty or unset, it is skipped gracefully.

  hooks.on_pin    Runs when an answer requests pinning.
                  Placeholders: {{summary}}, {{ttl}}, {{decision_id}},
                                {{choice}}, {{question}}, {{freeform}}

  hooks.on_wake   Runs when a decision requests waking its agent.
                  Placeholders: {{server_id}}, {{agent_id}}, {{decision_id}},
                                {{answer}}, {{host}}

## Example

  {
    "url": "https://nod.example.com",
    "hooks": {
      "on_pin": "printf '%s (%s)\n' {{summary}} {{ttl}} >> ~/.nod-pins.log",
      "on_wake": "my-agent-cli notify --id {{agent_id}} --msg {{answer}}",
    },
  }

## Flags

  --dry-run              Log rendered hook commands without executing them
  --heartbeat-interval   Send periodic POST /v1/agents/heartbeat (0 to disable)
