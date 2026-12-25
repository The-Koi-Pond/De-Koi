// ──────────────────────────────────────────────
// Web Push (RFC 8030) with VAPID (RFC 8292) and aes128gcm payload encryption (RFC 8291 / RFC 8188)
// ──────────────────────────────────────────────
// Small, dependency-free sender for the runner: phone notifications when a character texts first or a reply
// finishes while no screen is watching.
import { createCipheriv, createECDH, createHmac, createPrivateKey, randomBytes, sign } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export interface PushSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface VapidKeys {
  /** Uncompressed P-256 public key, base64url (65 bytes). */
  publicKey: string;
  /** P-256 private scalar, base64url (32 bytes). */
  privateKey: string;
  subject: string;
}

const RECORD_SIZE = 4096;
const PUSH_REQUEST_TIMEOUT_MS = 10_000;

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split(".").map((part) => Number.parseInt(part, 10));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const [a, b, c] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // Link-local / IMDS 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918 172.16.0.0/12
  if (a === 192 && b === 168) return true; // RFC1918 192.168.0.0/16
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmark 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function parseIpv6Hextets(ip: string): number[] | null {
  const normalized = ip.toLowerCase().split("%")[0] ?? "";
  let expanded = normalized;
  const lastColon = normalized.lastIndexOf(":");
  if (lastColon !== -1 && normalized.slice(lastColon + 1).includes(".")) {
    const v4Parts = normalized
      .slice(lastColon + 1)
      .split(".")
      .map((part) => Number.parseInt(part, 10));
    if (v4Parts.length !== 4 || v4Parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
      return null;
    }
    const hi = ((v4Parts[0]! << 8) | v4Parts[1]!).toString(16);
    const lo = ((v4Parts[2]! << 8) | v4Parts[3]!).toString(16);
    expanded = `${normalized.slice(0, lastColon)}:${hi}:${lo}`;
  }
  const halves = expanded.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":").filter(Boolean) : [];
  const right = halves[1] ? halves[1].split(":").filter(Boolean) : [];
  if (halves.length === 1 && left.length !== 8) return null;
  const missing = 8 - left.length - right.length;
  if (missing < 0) return null;
  const all = [...left, ...Array<string>(missing).fill("0"), ...right];
  if (all.length !== 8) return null;
  const hextets: number[] = [];
  for (const part of all) {
    if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
    hextets.push(Number.parseInt(part, 16));
  }
  return hextets;
}

function isPrivateOrReservedIpv6(ip: string): boolean {
  const h = parseIpv6Hextets(ip);
  if (!h) return true;
  const allZeroExceptLast = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0;
  if (allZeroExceptLast && (h[6] === 0 || (h[6] === 0 && h[7] === 1))) {
    // :: and ::1 (and IPv4-compatible ::w.x.y.z)
    if (h[6] === 0 && (h[7] === 0 || h[7] === 1)) return true;
  }
  // IPv4-mapped ::ffff:w.x.y.z or IPv4-translated ::ffff:0:w.x.y.z
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff) {
    const v4 = `${h[6]! >> 8}.${h[6]! & 0xff}.${h[7]! >> 8}.${h[7]! & 0xff}`;
    return isPrivateOrReservedIpv4(v4);
  }
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0xffff && h[5] === 0) {
    const v4 = `${h[6]! >> 8}.${h[6]! & 0xff}.${h[7]! >> 8}.${h[7]! & 0xff}`;
    return isPrivateOrReservedIpv4(v4);
  }
  // NAT64 well-known prefix 64:ff9b::/96
  if (h[0] === 0x0064 && h[1] === 0xff9b && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) {
    const v4 = `${h[6]! >> 8}.${h[6]! & 0xff}.${h[7]! >> 8}.${h[7]! & 0xff}`;
    return isPrivateOrReservedIpv4(v4);
  }
  // ULA fc00::/7, link-local fe80::/10, multicast ff00::/8, documentation 2001:db8::/32
  if ((h[0]! & 0xfe00) === 0xfc00) return true;
  if ((h[0]! & 0xffc0) === 0xfe80) return true;
  if ((h[0]! & 0xff00) === 0xff00) return true;
  if (h[0] === 0x2001 && h[1] === 0x0db8) return true;
  if (allZeroExceptLast) return true;
  return false;
}

export function isPrivateOrReservedIp(address: string): boolean {
  const cleaned = address.trim().replace(/^\[|\]$/g, "");
  const version = isIP(cleaned);
  if (version === 4) return isPrivateOrReservedIpv4(cleaned);
  if (version === 6) return isPrivateOrReservedIpv6(cleaned);
  return true;
}

/** Validates that a Web Push endpoint is a public HTTPS URL without embedded credentials or local targets. */
export function isAllowedPushEndpointUrl(endpoint: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) return false;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return false;
  }
  const unbracketed = host.replace(/^\[|\]$/g, "");
  if (isIP(unbracketed) !== 0) {
    return !isPrivateOrReservedIp(unbracketed);
  }
  return true;
}

export type PushDnsLookup = (hostname: string) => Promise<Array<{ address: string }>>;

async function assertPublicPushEndpoint(endpoint: string, lookupImpl?: PushDnsLookup): Promise<void> {
  if (!isAllowedPushEndpointUrl(endpoint)) {
    throw new Error("Push subscription endpoint must be a public HTTPS URL");
  }
  if (!lookupImpl) return;
  const host = new URL(endpoint).hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) !== 0) return;
  const addresses = await lookupImpl(host);
  if (!addresses.length || addresses.some((entry) => isPrivateOrReservedIp(entry.address))) {
    throw new Error("Push subscription endpoint resolves to a private or reserved address");
  }
}

export function b64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

export function fromB64url(value: string): Buffer {
  return Buffer.from(value.replace(/\s+/g, ""), "base64url");
}

function hmac(key: Uint8Array, data: Uint8Array): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

export function generateVapidKeys(subject: string): VapidKeys {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { publicKey: b64url(ecdh.getPublicKey()), privateKey: b64url(ecdh.getPrivateKey()), subject };
}

/**
 * Encrypts `payload` for one subscription (RFC 8291 aes128gcm, one record). `senderPrivateKey` and `salt` are only
 * passed by tests (they must be random per message).
 */
export function encryptPushPayload(
  payload: Uint8Array,
  subscription: PushSubscription,
  testValues?: { senderPrivateKey: Buffer; salt: Buffer },
): Buffer {
  const uaPublic = fromB64url(subscription.keys.p256dh);
  const authSecret = fromB64url(subscription.keys.auth);
  if (uaPublic.length !== 65 || authSecret.length !== 16) throw new Error("Invalid push subscription keys");
  const sender = createECDH("prime256v1");
  if (testValues) sender.setPrivateKey(testValues.senderPrivateKey);
  else sender.generateKeys();
  const asPublic = sender.getPublicKey();
  const ecdhSecret = sender.computeSecret(uaPublic);
  const salt = testValues?.salt ?? randomBytes(16);

  const prkKey = hmac(authSecret, ecdhSecret);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = hmac(prkKey, Buffer.concat([keyInfo, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01", "binary")).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01", "binary")).subarray(0, 12);

  // One record: the payload, then the 0x02 "last record" delimiter.
  if (payload.length + 1 + 16 > RECORD_SIZE) throw new Error("Push payload too large");
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const ciphertext = Buffer.concat([
    cipher.update(Buffer.concat([payload, Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);

  const header = Buffer.alloc(16 + 4 + 1);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, ciphertext]);
}

/** `Authorization: vapid t=..., k=...` for one push service origin, valid for 12 hours. */
export function vapidAuthorization(endpoint: string, keys: VapidKeys, now = Date.now()): string {
  const audience = new URL(endpoint).origin;
  const header = b64url(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64url(
    Buffer.from(JSON.stringify({ aud: audience, exp: Math.floor(now / 1000) + 12 * 60 * 60, sub: keys.subject })),
  );
  const publicKey = fromB64url(keys.publicKey);
  const key = createPrivateKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      d: keys.privateKey,
      x: b64url(publicKey.subarray(1, 33)),
      y: b64url(publicKey.subarray(33, 65)),
    },
  });
  const signature = sign("sha256", Buffer.from(`${header}.${claims}`), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${header}.${claims}.${b64url(signature)}, k=${keys.publicKey}`;
}

export type PushResult = "sent" | "gone" | "failed";

/**
 * Sends one notification. "gone" means the subscription expired (404/410) and should be forgotten. `status` is the
 * push service's HTTP answer, kept so a refusal can be logged with its reason.
 */
export async function sendPush(
  subscription: PushSubscription,
  payload: Record<string, unknown>,
  keys: VapidKeys,
  fetchImpl: typeof fetch = fetch,
  lookupImpl: PushDnsLookup | undefined = fetchImpl === fetch
    ? (hostname) => lookup(hostname, { all: true })
    : undefined,
): Promise<{ result: PushResult; status: number }> {
  await assertPublicPushEndpoint(subscription.endpoint, lookupImpl);
  const body = encryptPushPayload(Buffer.from(JSON.stringify(payload)), subscription);
  const response = await fetchImpl(subscription.endpoint, {
    method: "POST",
    headers: {
      Authorization: vapidAuthorization(subscription.endpoint, keys),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: String(24 * 60 * 60),
      Urgency: "high",
    },
    body: new Uint8Array(body),
    redirect: "error",
    signal: AbortSignal.timeout(PUSH_REQUEST_TIMEOUT_MS),
  });
  const result: PushResult =
    response.status === 404 || response.status === 410 ? "gone" : response.ok ? "sent" : "failed";
  return { result, status: response.status };
}
