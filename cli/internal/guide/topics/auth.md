# nod auth — Authentication Headers

Every HTTP and WebSocket request sends whichever credentials are configured:

  Authorization: Bearer <api_token>
  CF-Access-Client-Id: <cf_access_client_id>
  CF-Access-Client-Secret: <cf_access_client_secret>

## Recommended Setup

Prefer environment variables (or your secret manager) over hardcoding tokens
in `~/.config/nod/config.jsonc`:

  export NOD_URL="https://nod.example.com"
  export NOD_API_TOKEN="..."
  export NOD_CF_ACCESS_CLIENT_ID="..."
  export NOD_CF_ACCESS_CLIENT_SECRET="..."

Fallback env names also supported:
  CF_ACCESS_CLIENT_ID
  CF_ACCESS_CLIENT_SECRET

## Verify

  nod doctor
