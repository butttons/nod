import { beforeEach, describe, expect, it, vi } from "vitest";
import { authenticateRequest, clearJwksCache, constantTimeEqual } from "../src/auth";
import type { Env } from "../src/types";

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    NOD_HUB: {} as DurableObjectNamespace,
    DEV_BYPASS_AUTH: "false",
    ...overrides,
  };
}

async function generateRs256KeyPairAndJwt(payload: Record<string, unknown>, kid = "test-kid-1") {
  const keyPair = (await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const publicJwk = (await crypto.subtle.exportKey("jwk", keyPair.publicKey)) as JsonWebKey & {
    kid?: string;
    alg?: string;
    use?: string;
  };
  publicJwk.kid = kid;
  publicJwk.alg = "RS256";
  publicJwk.use = "sig";

  const headerB64 = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT", kid }));
  const payloadB64 = base64UrlEncode(JSON.stringify(payload));
  const data = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const sig = new Uint8Array(
    await crypto.subtle.sign("RSASSA-PKCS1-v1_5", keyPair.privateKey, data),
  );
  const jwt = `${headerB64}.${payloadB64}.${base64UrlEncode(sig)}`;
  return { jwt, publicJwk };
}

describe("auth middleware", () => {
  beforeEach(() => {
    clearJwksCache();
  });

  it("constantTimeEqual compares accurately", () => {
    expect(constantTimeEqual("secret", "secret")).toBe(true);
    expect(constantTimeEqual("secret", "secreT")).toBe(false);
    expect(constantTimeEqual("short", "longer")).toBe(false);
    expect(constantTimeEqual("", "")).toBe(true);
  });

  it("allows all requests when DEV_BYPASS_AUTH is true", async () => {
    const req = new Request("https://nod.example.com/v1/decisions");
    const res = await authenticateRequest(req, makeEnv({ DEV_BYPASS_AUTH: "true" }));
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.auth).toEqual({ kind: "dev", subject: "dev@local" });
    }
  });

  it("rejects unauthenticated requests with 401", async () => {
    const req = new Request("https://nod.example.com/v1/decisions");
    const res = await authenticateRequest(req, makeEnv({ NOD_API_TOKEN: "tok_123" }));
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.response.status).toBe(401);
      const body = (await res.response.json()) as { error: string };
      expect(body.error).toBe("unauthorized");
    }
  });

  it("accepts valid Authorization Bearer token and rejects wrong token", async () => {
    const env = makeEnv({ NOD_API_TOKEN: "super-secret-token" });

    const okReq = new Request("https://nod.example.com/v1/decisions", {
      headers: { Authorization: "Bearer super-secret-token" },
    });
    const okRes = await authenticateRequest(okReq, env);
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.auth.kind).toBe("bearer");
    }

    const badReq = new Request("https://nod.example.com/v1/decisions", {
      headers: { Authorization: "Bearer wrong-token" },
    });
    const badRes = await authenticateRequest(badReq, env);
    expect(badRes.ok).toBe(false);
    if (!badRes.ok) {
      expect(badRes.response.status).toBe(401);
    }
  });

  it("accepts ?token= query param only on /v1/ws", async () => {
    const env = makeEnv({ NOD_API_TOKEN: "ws-secret" });

    const wsReq = new Request("https://nod.example.com/v1/ws?token=ws-secret");
    const wsRes = await authenticateRequest(wsReq, env);
    expect(wsRes.ok).toBe(true);

    const restReq = new Request("https://nod.example.com/v1/decisions?token=ws-secret");
    const restRes = await authenticateRequest(restReq, env);
    expect(restRes.ok).toBe(false);
  });

  it("verifies Cloudflare Access service tokens", async () => {
    const env = makeEnv({
      CF_ACCESS_SERVICE_CLIENT_ID: "cid.access",
      CF_ACCESS_SERVICE_CLIENT_SECRET: "csecret",
    });

    const okReq = new Request("https://nod.example.com/v1/decisions", {
      headers: {
        "CF-Access-Client-Id": "cid.access",
        "CF-Access-Client-Secret": "csecret",
      },
    });
    const okRes = await authenticateRequest(okReq, env);
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.auth).toEqual({ kind: "service-token", subject: "cid.access" });
    }

    const badReq = new Request("https://nod.example.com/v1/decisions", {
      headers: {
        "CF-Access-Client-Id": "cid.access",
        "CF-Access-Client-Secret": "wrong",
      },
    });
    const badRes = await authenticateRequest(badReq, env);
    expect(badRes.ok).toBe(false);
  });

  it("allows service tokens when upstream Cf-Access-Jwt-Assertion is present and secrets unset", async () => {
    const env = makeEnv();
    const fakeJwt = `${base64UrlEncode('{"alg":"RS256"}')}.${base64UrlEncode('{"sub":"svc"}')}.sig`;
    const req = new Request("https://nod.example.com/v1/decisions", {
      headers: {
        "CF-Access-Client-Id": "edge-svc.access",
        "CF-Access-Client-Secret": "anything",
        "Cf-Access-Jwt-Assertion": fakeJwt,
      },
    });
    const res = await authenticateRequest(req, env);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.auth).toEqual({ kind: "service-token", subject: "edge-svc.access" });
    }
  });

  it("trusts decoded Cf-Access-Jwt-Assertion when team domain/aud are not configured", async () => {
    const env = makeEnv();
    const jwt = `${base64UrlEncode('{"alg":"RS256"}')}.${base64UrlEncode('{"email":"user@example.com"}')}.sig`;
    const req = new Request("https://nod.example.com/v1/decisions", {
      headers: { "Cf-Access-Jwt-Assertion": jwt },
    });
    const res = await authenticateRequest(req, env);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.auth).toEqual({ kind: "cf-access", subject: "user@example.com" });
    }
  });

  it("verifies RS256 Cf-Access-Jwt-Assertion signature, aud, exp, and caches JWKS", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const { jwt, publicJwk } = await generateRs256KeyPairAndJwt({
      email: "user@example.com",
      aud: ["aud-nod"],
      exp: nowSec + 3600,
    });

    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ keys: [publicJwk] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const env = makeEnv({
      CF_ACCESS_TEAM_DOMAIN: "acme.cloudflareaccess.com",
      CF_ACCESS_AUD: "aud-nod",
    });

    const req = new Request("https://nod.example.com/v1/decisions", {
      headers: { "Cf-Access-Jwt-Assertion": jwt },
    });

    const first = await authenticateRequest(req, env);
    const second = await authenticateRequest(req, env);

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (first.ok) {
      expect(first.auth).toEqual({ kind: "cf-access", subject: "user@example.com" });
    }
    // Second verification should hit the in-memory JWKS cache.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://acme.cloudflareaccess.com/cdn-cgi/access/certs",
    );
  });

  it("rejects expired or wrong-aud Cloudflare Access JWT", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const { jwt: expiredJwt, publicJwk } = await generateRs256KeyPairAndJwt({
      email: "user@example.com",
      aud: ["aud-nod"],
      exp: nowSec - 60,
    });
    const { jwt: wrongAudJwt } = await generateRs256KeyPairAndJwt({
      email: "user@example.com",
      aud: ["other-aud"],
      exp: nowSec + 3600,
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ keys: [publicJwk] }), { status: 200 }),
    );

    const env = makeEnv({
      CF_ACCESS_TEAM_DOMAIN: "acme.cloudflareaccess.com",
      CF_ACCESS_AUD: "aud-nod",
    });

    const expiredRes = await authenticateRequest(
      new Request("https://nod.example.com/v1/decisions", {
        headers: { "Cf-Access-Jwt-Assertion": expiredJwt },
      }),
      env,
    );
    expect(expiredRes.ok).toBe(false);

    const wrongAudRes = await authenticateRequest(
      new Request("https://nod.example.com/v1/decisions", {
        headers: { "Cf-Access-Jwt-Assertion": wrongAudJwt },
      }),
      env,
    );
    expect(wrongAudRes.ok).toBe(false);
  });
});
