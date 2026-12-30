import { createCipheriv, createECDH, createHmac, createPrivateKey, randomBytes, sign } from "node:crypto";
import dns from "node:dns";
import https from "node:https";
import net from "node:net";

export interface PushSubscription {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
  subject: string;
}

/** @public DNS resolver signature accepted by `sendPush`. */
export type PushDnsLookup = (hostname: string) => Promise<Array<{ address: string; family?: number }>>;

export type PushResult = "sent" | "gone" | "failed";

const RECORD_SIZE = 4096;
const PUSH_TIMEOUT_MS = 10_000;
const VAPID_TTL_SECONDS = 12 * 60 * 60;

export function b64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

export function fromB64url(value: string): Buffer {
  return Buffer.from(value.replace(/\s+/g, ""), "base64url");
}

function padTo32Bytes(bytes: Buffer): Buffer {
  if (bytes.length === 32) return bytes;
  if (bytes.length < 32) {
    const padded = Buffer.alloc(32);
    bytes.copy(padded, 32 - bytes.length);
    return padded;
  }
  return bytes.subarray(bytes.length - 32);
}

function parseIpv4Octets(address: string): [number, number, number, number] | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const value = Number(part);
    if (!Number.isInteger(value) || value < 0 || value > 255) return null;
    octets.push(value);
  }
  return [octets[0]!, octets[1]!, octets[2]!, octets[3]!];
}

function isBlockedIpv4(address: string): boolean {
  const octets = parseIpv4Octets(address);
  if (!octets) return true;
  const [a, b, c] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 169 && b === 254) return true; // 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved
  return false;
}

function expandIpv6Hextets(address: string): number[] | null {
  let normalized = address.toLowerCase();
  const zoneIndex = normalized.indexOf("%");
  if (zoneIndex >= 0) normalized = normalized.slice(0, zoneIndex);

  if (normalized.includes(".")) {
    const lastColon = normalized.lastIndexOf(":");
    if (lastColon < 0) return null;
    const ipv4Part = normalized.slice(lastColon + 1);
    const octets = parseIpv4Octets(ipv4Part);
    if (!octets) return null;
    const high = ((octets[0] << 8) | octets[1]).toString(16);
    const low = ((octets[2] << 8) | octets[3]).toString(16);
    normalized = `${normalized.slice(0, lastColon)}:${high}:${low}`;
  }

  const halves = normalized.split("::");
  if (halves.length > 2) return null;

  let groups: string[];
  if (halves.length === 2) {
    const left = halves[0] ? halves[0].split(":") : [];
    const right = halves[1] ? halves[1].split(":") : [];
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    groups = [...left, ...Array<string>(missing).fill("0"), ...right];
  } else {
    groups = normalized.split(":");
    if (groups.length !== 8) return null;
  }

  const hextets: number[] = [];
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    hextets.push(Number.parseInt(group, 16));
  }
  return hextets;
}

function isBlockedIpv6(address: string): boolean {
  const hextets = expandIpv6Hextets(address);
  if (!hextets) return true;
  const [h0, h1, h2, h3, h4, h5] = hextets as [number, number, number, number, number, number, number, number];

  // ::, ::1, IPv4-compatible, and any all-zero-high-6-hextets address
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) return true;
  // IPv4-mapped ::ffff:w.x.y.z
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0xffff) return true;
  // IPv4-translated ::ffff:0:w.x.y.z
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0xffff && h5 === 0) return true;
  // NAT64 64:ff9b::/96
  if (h0 === 0x0064 && h1 === 0xff9b && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) return true;
  // NAT64 local-use 64:ff9b:1::/48
  if (h0 === 0x0064 && h1 === 0xff9b && h2 === 0x0001) return true;
  // Discard-only 100::/64
  if (h0 === 0x0100 && h1 === 0 && h2 === 0 && h3 === 0) return true;
  // Teredo 2001:0::/32
  if (h0 === 0x2001 && h1 === 0x0000) return true;
  // Documentation 2001:db8::/32
  if (h0 === 0x2001 && h1 === 0x0db8) return true;
  // 6to4 2002::/16
  if (h0 === 0x2002) return true;
  // ULA fc00::/7
  if ((h0 & 0xfe00) === 0xfc00) return true;
  // Link-local fe80::/10
  if ((h0 & 0xffc0) === 0xfe80) return true;
  // Site-local fec0::/10
  if ((h0 & 0xffc0) === 0xfec0) return true;
  // Multicast ff00::/8
  if ((h0 & 0xff00) === 0xff00) return true;

  return false;
}

function isBlockedIpAddress(address: string): boolean {
  const clean = address.trim().replace(/^\[|\]$/g, "");
  const withoutZone = clean.split("%")[0] ?? "";
  const version = net.isIP(withoutZone);
  if (version === 4) return isBlockedIpv4(withoutZone);
  if (version === 6) return isBlockedIpv6(withoutZone);
  return true;
}

function normalizeHostname(url: URL): string {
  const raw = url.hostname;
  const unbracketed = raw.startsWith("[") && raw.endsWith("]") ? raw.slice(1, -1) : raw;
  return unbracketed.toLowerCase().replace(/\.+$/, "");
}

export function isAllowedPushEndpointUrl(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }

  if (url.protocol !== "https:") return false;
  if (url.username || url.password) return false;

  const host = normalizeHostname(url);
  if (!host) return false;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return false;
  }

  if (net.isIP(host) !== 0) {
    return !isBlockedIpAddress(host);
  }

  return true;
}

export function generateVapidKeys(subject: string): VapidKeys {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    publicKey: b64url(ecdh.getPublicKey()),
    privateKey: b64url(padTo32Bytes(ecdh.getPrivateKey())),
    subject,
  };
}

function hmacSha256(key: Uint8Array, data: Uint8Array): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

export function encryptPushPayload(
  payload: Buffer | Uint8Array,
  subscription: PushSubscription,
  testValues?: { senderPrivateKey?: Buffer; salt?: Buffer },
): Buffer {
  const uaPublic = fromB64url(subscription.keys.p256dh);
  const authSecret = fromB64url(subscription.keys.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04 || authSecret.length !== 16) {
    throw new Error("Invalid push subscription keys");
  }

  const plaintext = Buffer.from(payload);
  if (plaintext.length + 1 + 16 > RECORD_SIZE) {
    throw new Error("Push payload too large");
  }

  const ecdh = createECDH("prime256v1");
  if (testValues?.senderPrivateKey) {
    ecdh.setPrivateKey(testValues.senderPrivateKey);
  } else {
    ecdh.generateKeys();
  }
  const asPublic = ecdh.getPublicKey();
  const ecdhSecret = ecdh.computeSecret(uaPublic);
  const salt = testValues?.salt ? Buffer.from(testValues.salt) : randomBytes(16);

  const prkKey = hmacSha256(authSecret, ecdhSecret);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic, Buffer.from([0x01])]);
  const ikm = hmacSha256(prkKey, keyInfo);

  const prk = hmacSha256(salt, ikm);
  const cek = hmacSha256(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16);
  const nonce = hmacSha256(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12);

  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const padded = Buffer.concat([plaintext, Buffer.from([0x02])]);
  const encrypted = Buffer.concat([cipher.update(padded), cipher.final(), cipher.getAuthTag()]);

  const header = Buffer.alloc(16 + 4 + 1 + asPublic.length);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(asPublic.length, 20);
  asPublic.copy(header, 21);

  return Buffer.concat([header, encrypted]);
}

export function vapidAuthorization(endpoint: string, keys: VapidKeys, now = Date.now()): string {
  const aud = new URL(endpoint).origin;
  const exp = Math.floor(now / 1000) + VAPID_TTL_SECONDS;
  const header = b64url(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64url(Buffer.from(JSON.stringify({ aud, exp, sub: keys.subject })));
  const signingInput = `${header}.${claims}`;

  const rawPublic = fromB64url(keys.publicKey);
  const rawPrivate = fromB64url(keys.privateKey);
  const privateKey = createPrivateKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      x: b64url(rawPublic.subarray(1, 33)),
      y: b64url(rawPublic.subarray(33, 65)),
      d: b64url(padTo32Bytes(rawPrivate)),
    },
  });

  const signature = sign("sha256", Buffer.from(signingInput), {
    key: privateKey,
    dsaEncoding: "ieee-p1363",
  });

  return `vapid t=${signingInput}.${b64url(signature)}, k=${keys.publicKey}`;
}

const defaultPushDnsLookup: PushDnsLookup = async (hostname) =>
  dns.promises.lookup(hostname, { all: true, verbatim: true });

function resultFromStatus(status: number, ok: boolean): { result: PushResult; status: number } {
  if (status === 404 || status === 410) return { result: "gone", status };
  if (ok) return { result: "sent", status };
  return { result: "failed", status };
}

function sendPinnedHttpsPush(
  url: URL,
  host: string,
  pinned: { address: string; family: 4 | 6 },
  headers: Record<string, string>,
  body: Buffer,
): Promise<{ result: PushResult; status: number }> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: host,
        port: url.port ? Number(url.port) : 443,
        path: `${url.pathname}${url.search}`,
        method: "POST",
        headers: {
          ...headers,
          "Content-Length": String(body.length),
        },
        servername: net.isIP(host) === 0 ? host : undefined,
        timeout: PUSH_TIMEOUT_MS,
        lookup: (_hostname, options, callback) => {
          if (typeof options === "object" && options !== null && options.all) {
            callback(null, [{ address: pinned.address, family: pinned.family }]);
            return;
          }
          callback(null, pinned.address, pinned.family);
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        res.resume();
        if (status >= 300 && status < 400) {
          reject(new Error("Push subscription endpoint redirects are not allowed"));
          return;
        }
        resolve(resultFromStatus(status, status >= 200 && status < 300));
      },
    );

    req.on("timeout", () => {
      req.destroy(new Error("Push request timed out"));
    });
    req.on("error", reject);
    req.end(body);
  });
}

export async function sendPush(
  subscription: PushSubscription,
  payload: unknown,
  keys: VapidKeys,
  fetchImpl: typeof fetch = fetch,
  lookupImpl: PushDnsLookup = defaultPushDnsLookup,
): Promise<{ result: PushResult; status: number }> {
  if (!isAllowedPushEndpointUrl(subscription.endpoint)) {
    throw new Error("Push subscription endpoint must be a public HTTPS URL");
  }

  const url = new URL(subscription.endpoint);
  const host = normalizeHostname(url);
  const literalFamily = net.isIP(host);

  let pinned: { address: string; family: 4 | 6 };
  if (literalFamily === 4 || literalFamily === 6) {
    if (isBlockedIpAddress(host)) {
      throw new Error("Push subscription endpoint resolves to a private or reserved address");
    }
    pinned = { address: host, family: literalFamily };
  } else {
    const addresses = await lookupImpl(host);
    if (!Array.isArray(addresses) || addresses.length === 0) {
      throw new Error("Push subscription endpoint did not resolve");
    }
    for (const entry of addresses) {
      if (!entry?.address || isBlockedIpAddress(entry.address)) {
        throw new Error("Push subscription endpoint resolves to a private or reserved address");
      }
    }
    const first = addresses[0]!;
    const family = first.family === 4 || first.family === 6 ? first.family : (net.isIP(first.address) as 4 | 6);
    pinned = { address: first.address, family };
  }

  const body = encryptPushPayload(Buffer.from(JSON.stringify(payload)), subscription);
  const headers: Record<string, string> = {
    Authorization: vapidAuthorization(subscription.endpoint, keys),
    "Content-Encoding": "aes128gcm",
    "Content-Type": "application/octet-stream",
    TTL: "86400",
    Urgency: "high",
  };

  if (fetchImpl === fetch) {
    return sendPinnedHttpsPush(url, host, pinned, headers, body);
  }

  const response = await fetchImpl(subscription.endpoint, {
    method: "POST",
    headers,
    body: new Uint8Array(body),
    redirect: "error",
    signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
  });
  return resultFromStatus(response.status, response.ok);
}
