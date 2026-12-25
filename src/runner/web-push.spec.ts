import { createECDH, createPublicKey, randomBytes, verify } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  b64url,
  encryptPushPayload,
  fromB64url,
  generateVapidKeys,
  isAllowedPushEndpointUrl,
  sendPush,
  vapidAuthorization,
} from "./web-push";

describe("web push", () => {
  it("encrypts exactly like the RFC 8291 example", () => {
    // RFC 8291 section 5 / appendix A: same keys, salt and plaintext give the published message body.
    const body = encryptPushPayload(
      Buffer.from("When I grow up, I want to be a watermelon"),
      {
        endpoint: "https://push.example.net/push/JzLQ3raZJfFBR0aqvOMsLrt54w4rJUsV",
        keys: {
          p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
          auth: "BTBZMqHH6r4Tts7J_aSIgg",
        },
      },
      {
        senderPrivateKey: fromB64url("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"),
        salt: fromB64url("DGv6ra1nlYgDCS1FRnbzlw"),
      },
    );
    expect(b64url(body)).toBe(
      "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
    );
  });

  it("signs a VAPID token for the push service's origin that verifies with the public key", () => {
    const keys = generateVapidKeys("mailto:notifications@example.com");
    const header = vapidAuthorization("https://fcm.googleapis.com/fcm/send/abc", keys, Date.UTC(2026, 9, 19));
    const [, token, key] = header.match(/^vapid t=([^,]+), k=(.+)$/) ?? [];
    expect(key).toBe(keys.publicKey);
    const [head, claims, signature] = token!.split(".");
    const payload = JSON.parse(fromB64url(claims!).toString()) as { aud: string; exp: number; sub: string };
    expect(payload.aud).toBe("https://fcm.googleapis.com");
    expect(payload.sub).toBe("mailto:notifications@example.com");
    const raw = fromB64url(keys.publicKey);
    const publicKey = createPublicKey({
      format: "jwk",
      key: { kty: "EC", crv: "P-256", x: b64url(raw.subarray(1, 33)), y: b64url(raw.subarray(33)) },
    });
    expect(
      verify(
        "sha256",
        Buffer.from(`${head}.${claims}`),
        { key: publicKey, dsaEncoding: "ieee-p1363" },
        fromB64url(signature!),
      ),
    ).toBe(true);
  });

  it("rejects non-HTTPS, credentialed, loopback, private, IMDS, and IPv4-mapped IPv6 endpoints", () => {
    for (const blocked of [
      "http://fcm.googleapis.com/fcm/send/a",
      "https://user:pass@fcm.googleapis.com/fcm/send/a",
      "https://127.0.0.1:8787/api/profile/export",
      "https://localhost/push",
      "https://169.254.169.254/latest/meta-data/",
      "https://10.0.0.5/push",
      "https://172.16.0.1/push",
      "https://192.168.1.10/push",
      "https://[::1]/push",
      "https://[::ffff:127.0.0.1]/push",
      "https://[::ffff:169.254.169.254]/push",
    ]) {
      expect(isAllowedPushEndpointUrl(blocked), blocked).toBe(false);
    }
    expect(isAllowedPushEndpointUrl("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
  });

  it("rejects DNS-resolved private targets and enforces redirect:error and timeout in sendPush", async () => {
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    const keys = generateVapidKeys("mailto:notifications@example.com");
    const sub = {
      endpoint: "https://push.example.net/send/1",
      keys: { p256dh: b64url(ecdh.getPublicKey()), auth: b64url(randomBytes(16)) },
    };
    const fetchMock = vi.fn(async () => new Response(null, { status: 201 })) as unknown as typeof fetch;

    await expect(
      sendPush(sub, { title: "hi" }, keys, fetchMock, async () => [{ address: "127.0.0.1" }]),
    ).rejects.toThrow(/private or reserved/i);
    expect(fetchMock).not.toHaveBeenCalled();

    const res = await sendPush(sub, { title: "hi" }, keys, fetchMock, async () => [{ address: "93.184.216.34" }]);
    expect(res).toEqual({ result: "sent", status: 201 });
    expect(fetchMock).toHaveBeenCalledWith(
      sub.endpoint,
      expect.objectContaining({
        redirect: "error",
        signal: expect.any(AbortSignal),
      }),
    );
  });
});
