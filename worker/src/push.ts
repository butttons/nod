import type { Decision, Env, PushSubscriptionRecord } from "./types";

const encoder = new TextEncoder();

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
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

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((acc, a) => acc + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

async function importVapidPrivateKey(
  publicKeyB64: string,
  privateKeyB64: string,
): Promise<CryptoKey> {
  const privBytes = base64UrlDecode(privateKeyB64);
  if (privBytes.length === 32) {
    // Standard raw 32-byte EC P-256 scalar paired with 65-byte uncompressed public key.
    const pubBytes = base64UrlDecode(publicKeyB64);
    if (pubBytes.length !== 65 || pubBytes[0] !== 0x04) {
      throw new Error("Invalid uncompressed P-256 VAPID public key");
    }
    const x = base64UrlEncode(pubBytes.slice(1, 33));
    const y = base64UrlEncode(pubBytes.slice(33, 65));
    const d = base64UrlEncode(privBytes);
    return crypto.subtle.importKey(
      "jwk",
      { kty: "EC", crv: "P-256", x, y, d, key_ops: ["sign"], ext: true },
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign"],
    );
  }

  return crypto.subtle.importKey(
    "pkcs8",
    privBytes as BufferSource,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
}

/**
 * Create a VAPID Authorization header JWT (ES256).
 */
export async function createVapidJwt(
  endpoint: string,
  publicKeyB64: string,
  privateKeyB64: string,
  subject: string,
): Promise<string> {
  const origin = new URL(endpoint).origin;
  const header = base64UrlEncode(encoder.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const payload = base64UrlEncode(
    encoder.encode(
      JSON.stringify({
        aud: origin,
        exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
        sub: subject,
      }),
    ),
  );
  const signingInput = encoder.encode(`${header}.${payload}`);
  const key = await importVapidPrivateKey(publicKeyB64, privateKeyB64);
  const signature = new Uint8Array(
    await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, signingInput as BufferSource),
  );
  return `${header}.${payload}.${base64UrlEncode(signature)}`;
}

async function hkdf(
  salt: Uint8Array,
  ikm: Uint8Array,
  info: Uint8Array,
  lengthBytes: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", ikm as BufferSource, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: salt as BufferSource,
      info: info as BufferSource,
    },
    key,
    lengthBytes * 8,
  );
  return new Uint8Array(bits);
}

/**
 * Encrypt a Web Push payload according to RFC 8291 (aes128gcm content encoding).
 */
export async function encryptWebPushPayload(
  payloadText: string,
  p256dhB64: string,
  authB64: string,
): Promise<Uint8Array> {
  const uaPublicBytes = base64UrlDecode(p256dhB64);
  const authSecret = base64UrlDecode(authB64);

  const uaPublicKey = await crypto.subtle.importKey(
    "raw",
    uaPublicBytes as BufferSource,
    { name: "ECDH", namedCurve: "P-256" },
    true,
    [],
  );

  const asKeyPair = (await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  )) as CryptoKeyPair;

  const asPublicBytes = new Uint8Array(
    (await crypto.subtle.exportKey("raw", asKeyPair.publicKey)) as ArrayBuffer,
  );
  const sharedSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: uaPublicKey } as unknown as SubtleCryptoDeriveKeyAlgorithm,
      asKeyPair.privateKey,
      256,
    ),
  );

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const keyInfo = concatBytes(
    encoder.encode("WebPush: info\0"),
    uaPublicBytes,
    asPublicBytes,
  );
  const ikm = await hkdf(authSecret, sharedSecret, keyInfo, 32);

  const cek = await hkdf(salt, ikm, encoder.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, encoder.encode("Content-Encoding: nonce\0"), 12);

  const aesKey = await crypto.subtle.importKey("raw", cek as BufferSource, "AES-GCM", false, ["encrypt"]);
  const plaintext = concatBytes(encoder.encode(payloadText), new Uint8Array([0x02]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce as BufferSource },
      aesKey,
      plaintext as BufferSource,
    ),
  );

  // aes128gcm content-coding header: salt(16) || rs(4) || idlen(1) || keyid(65)
  const recordSize = new Uint8Array([0x00, 0x00, 0x10, 0x00]); // 4096
  const idLen = new Uint8Array([asPublicBytes.length]);
  return concatBytes(salt, recordSize, idLen, asPublicBytes, ciphertext);
}

export async function sendPushNotification(
  subscription: PushSubscriptionRecord,
  payload: Record<string, unknown>,
  env: Env,
): Promise<boolean> {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) {
    return false;
  }
  const subject = env.VAPID_SUBJECT ?? "mailto:admin@example.com";
  const body = await encryptWebPushPayload(
    JSON.stringify(payload),
    subscription.p256dh,
    subscription.auth,
  );
  const jwt = await createVapidJwt(
    subscription.endpoint,
    env.VAPID_PUBLIC_KEY,
    env.VAPID_PRIVATE_KEY,
    subject,
  );

  const res = await fetch(subscription.endpoint, {
    method: "POST",
    headers: {
      Authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}`,
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "300",
      Urgency: "high",
    },
    body: body as BodyInit,
  });
  return res.ok;
}

export async function notifyBlockingDecision(
  subscriptions: PushSubscriptionRecord[],
  decision: Decision,
  env: Env,
): Promise<void> {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY || subscriptions.length === 0) {
    return;
  }
  const payload = {
    type: "decision.created",
    id: decision.id,
    priority: decision.priority,
    title: decision.agent?.title ? `Nod: ${decision.agent.title}` : "Blocking decision waiting",
    body: decision.question,
    url: `/?id=${encodeURIComponent(decision.id)}`,
  };
  await Promise.allSettled(
    subscriptions.map((sub) => sendPushNotification(sub, payload, env)),
  );
}
