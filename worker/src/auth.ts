import type { AuthContext, Env } from "./types";

interface JwkKey extends JsonWebKey {
  kid?: string;
  alg?: string;
  use?: string;
}

interface JwksResponse {
  keys?: JwkKey[];
}

interface CachedJwks {
  keys: Map<string, JwkKey>;
  fetchedAt: number;
}

const JWKS_CACHE_TTL_MS = 5 * 60 * 1000;
const jwksCache = new Map<string, CachedJwks>();

export function clearJwksCache(): void {
  jwksCache.clear();
}

export function unauthorizedResponse(message = "Authentication required"): Response {
  return new Response(
    JSON.stringify({ error: "unauthorized", message }),
    {
      status: 401,
      headers: { "content-type": "application/json; charset=utf-8" },
    },
  );
}

/**
 * Constant-time string comparison using UTF-8 byte buffers.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const maxLen = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < maxLen; i += 1) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

function base64UrlDecode(input: string): Uint8Array {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/");
  const rem = padded.length % 4;
  const b64 = rem === 0 ? padded : padded + "=".repeat(4 - rem);
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeJwtPart<T>(part: string): T | null {
  try {
    const bytes = base64UrlDecode(part);
    const json = new TextDecoder().decode(bytes);
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

interface JwtHeader {
  alg?: string;
  kid?: string;
  typ?: string;
}

interface JwtPayload {
  aud?: string | string[];
  exp?: number;
  nbf?: number;
  iat?: number;
  iss?: string;
  sub?: string;
  email?: string;
  common_name?: string;
}

async function fetchJwks(teamDomain: string, forceRefresh = false): Promise<Map<string, JwkKey>> {
  const normalizedDomain = teamDomain.replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const cached = jwksCache.get(normalizedDomain);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < JWKS_CACHE_TTL_MS) {
    return cached.keys;
  }

  const url = `https://${normalizedDomain}/cdn-cgi/access/certs`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch Cloudflare Access JWKS (${res.status})`);
  }
  const body = (await res.json()) as JwksResponse;
  const keys = new Map<string, JwkKey>();
  for (const key of body.keys ?? []) {
    if (key.kid) {
      keys.set(key.kid, key);
    }
  }
  jwksCache.set(normalizedDomain, { keys, fetchedAt: Date.now() });
  return keys;
}

function matchesAud(payloadAud: string | string[] | undefined, expectedAud: string): boolean {
  if (!payloadAud) return false;
  if (Array.isArray(payloadAud)) {
    return payloadAud.includes(expectedAud);
  }
  return payloadAud === expectedAud;
}

async function verifyAccessJwt(
  token: string,
  teamDomain: string,
  expectedAud: string,
): Promise<{ ok: true; payload: JwtPayload } | { ok: false; message: string }> {
  const parts = token.split(".");
  if (parts.length !== 3) {
    return { ok: false, message: "Malformed Cloudflare Access JWT" };
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeJwtPart<JwtHeader>(headerB64);
  const payload = decodeJwtPart<JwtPayload>(payloadB64);

  if (!header || !payload) {
    return { ok: false, message: "Invalid Cloudflare Access JWT encoding" };
  }
  if (header.alg !== "RS256") {
    return { ok: false, message: `Unsupported JWT algorithm: ${String(header.alg)}` };
  }
  if (!header.kid) {
    return { ok: false, message: "Missing JWT kid header" };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || payload.exp <= nowSec) {
    return { ok: false, message: "Cloudflare Access JWT expired" };
  }
  if (typeof payload.nbf === "number" && payload.nbf > nowSec + 60) {
    return { ok: false, message: "Cloudflare Access JWT not yet valid" };
  }
  if (!matchesAud(payload.aud, expectedAud)) {
    return { ok: false, message: "Cloudflare Access JWT audience mismatch" };
  }

  let keys: Map<string, JwkKey>;
  try {
    keys = await fetchJwks(teamDomain);
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "Failed to fetch Access JWKS",
    };
  }

  let jwk = keys.get(header.kid);
  if (!jwk) {
    // Retry once in case Access rotated signing keys.
    try {
      keys = await fetchJwks(teamDomain, true);
      jwk = keys.get(header.kid);
    } catch {
      return { ok: false, message: "Failed to refresh Cloudflare Access JWKS" };
    }
  }
  if (!jwk) {
    return { ok: false, message: "Unknown Cloudflare Access JWT signing key" };
  }

  try {
    const cryptoKey = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const data = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
    const sig = base64UrlDecode(sigB64);
    const valid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      cryptoKey,
      sig as BufferSource,
      data as BufferSource,
    );
    if (!valid) {
      return { ok: false, message: "Invalid Cloudflare Access JWT signature" };
    }
  } catch {
    return { ok: false, message: "Failed to verify Cloudflare Access JWT signature" };
  }

  return { ok: true, payload };
}

export async function authenticateRequest(
  request: Request,
  env: Env,
): Promise<{ ok: true; auth: AuthContext } | { ok: false; response: Response }> {
  if (env.DEV_BYPASS_AUTH === "true") {
    return { ok: true, auth: { kind: "dev", subject: "dev@local" } };
  }

  const url = new URL(request.url);
  const authHeader = request.headers.get("authorization");
  const wsQueryToken = url.pathname === "/v1/ws" ? url.searchParams.get("token") : null;

  // 1. Agent CLI / MCP Bearer token (or ?token= on /v1/ws)
  let bearerToken: string | null = null;
  if (authHeader && /^Bearer\s+/i.test(authHeader)) {
    bearerToken = authHeader.replace(/^Bearer\s+/i, "").trim();
  } else if (wsQueryToken) {
    bearerToken = wsQueryToken.trim();
  }

  if (bearerToken !== null) {
    if (env.NOD_API_TOKEN && constantTimeEqual(bearerToken, env.NOD_API_TOKEN)) {
      return { ok: true, auth: { kind: "bearer", subject: "agent-token" } };
    }
    return { ok: false, response: unauthorizedResponse("Invalid API bearer token") };
  }

  // 2. Cloudflare Access Service Token headers
  const clientId = request.headers.get("cf-access-client-id");
  const clientSecret = request.headers.get("cf-access-client-secret");
  const accessJwt = request.headers.get("cf-access-jwt-assertion");

  if (clientId && clientSecret) {
    if (env.CF_ACCESS_SERVICE_CLIENT_ID && env.CF_ACCESS_SERVICE_CLIENT_SECRET) {
      const idOk = constantTimeEqual(clientId, env.CF_ACCESS_SERVICE_CLIENT_ID);
      const secretOk = constantTimeEqual(clientSecret, env.CF_ACCESS_SERVICE_CLIENT_SECRET);
      if (idOk && secretOk) {
        return { ok: true, auth: { kind: "service-token", subject: clientId } };
      }
      return { ok: false, response: unauthorizedResponse("Invalid Cloudflare Access service token") };
    }
    // If service token secrets are not explicitly configured, allow if Access already validated upstream.
    if (accessJwt) {
      return { ok: true, auth: { kind: "service-token", subject: clientId } };
    }
    return {
      ok: false,
      response: unauthorizedResponse("Service token not configured or missing Access assertion"),
    };
  }

  // 3. Human UI Cloudflare Access JWT
  if (accessJwt) {
    if (env.CF_ACCESS_TEAM_DOMAIN && env.CF_ACCESS_AUD) {
      const result = await verifyAccessJwt(
        accessJwt,
        env.CF_ACCESS_TEAM_DOMAIN,
        env.CF_ACCESS_AUD,
      );
      if (!result.ok) {
        return { ok: false, response: unauthorizedResponse(result.message) };
      }
      const subject = result.payload.email ?? result.payload.sub ?? result.payload.common_name ?? "cf-access";
      return { ok: true, auth: { kind: "cf-access", subject } };
    }

    // No team domain/aud configured: decode payload and trust Cloudflare Access header.
    const parts = accessJwt.split(".");
    if (parts.length !== 3) {
      return { ok: false, response: unauthorizedResponse("Malformed Cf-Access-Jwt-Assertion header") };
    }
    const payload = decodeJwtPart<JwtPayload>(parts[1]);
    if (!payload) {
      return { ok: false, response: unauthorizedResponse("Invalid Cf-Access-Jwt-Assertion payload") };
    }
    const subject = payload.email ?? payload.sub ?? payload.common_name ?? "cf-access";
    return { ok: true, auth: { kind: "cf-access", subject } };
  }

  return { ok: false, response: unauthorizedResponse("Missing valid authentication credentials") };
}
