# nod config — JSONC Configuration

Default path: `~/.config/nod/config.jsonc`
Override path: `--config <path>` or `NOD_CONFIG=<path>`

Supports `//` line comments, `/* */` block comments, and trailing commas.

## Commands

  nod config init [--force]   Write a starter config.jsonc
  nod config path             Print resolved config file path
  nod config schema           Print the embedded JSON Schema

## Fields & Environment Overrides

  url                      Worker API base URL          (env: NOD_URL)
  api_token                Bearer API token             (env: NOD_API_TOKEN)
  cf_access_client_id      CF Access client ID          (env: NOD_CF_ACCESS_CLIENT_ID / CF_ACCESS_CLIENT_ID)
  cf_access_client_secret  CF Access client secret      (env: NOD_CF_ACCESS_CLIENT_SECRET / CF_ACCESS_CLIENT_SECRET)
  host                     Override os.Hostname()       (env: NOD_HOST)
  hooks.on_pin             Optional shell hook template on pinned answer
  hooks.on_wake            Optional shell hook template on agent wake

## Minimal Example

  {
    "url": "https://nod.example.com",
  }

## With Optional Hooks

  {
    "url": "https://nod.example.com",
    "hooks": {
      "on_pin": "printf '%s\n' {{summary}} >> ~/.nod-pins.log",
      "on_wake": "my-agent-cli notify --id {{agent_id}} --msg {{answer}}",
    },
  }
