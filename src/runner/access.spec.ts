import { describe, expect, it, vi } from "vitest";
import type http from "node:http";
import { checkRunnerAccess, RUNNER_AUTHORIZE_PATH, runnerAccessRequest, type RunnerAccessRequest } from "./access";

const access: RunnerAccessRequest = {
  peer: "172.18.0.3",
  method: "POST",
  headers: [
    ["authorization", "Basic dXNlcjpwYXNz"],
    ["x-forwarded-for", "192.168.1.157"],
  ],
};

function answering(status: number, body: unknown) {
  return vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status }));
}

// Finding 7: the runner's gate is de-koi-server's verdict, and anything unclear refuses.
describe("asking de-koi-server who may use the runner", () => {
  it("sends the caller's address and headers to the loopback route, with the runner's own login", async () => {
    const fetchImpl = answering(200, { allowed: true });

    const verdict = await checkRunnerAccess(
      "http://runner:secret@127.0.0.1:8787/",
      "Basic cnVubmVy",
      access,
      fetchImpl,
    );

    expect(verdict).toEqual({ allowed: true });
    const [url, init] = fetchImpl.mock.calls[0]!;
    // fetch refuses credentials in the URL; they ride in the header instead.
    expect(String(url)).toBe(`http://127.0.0.1:8787${RUNNER_AUTHORIZE_PATH}`);
    expect(init?.headers).toMatchObject({ authorization: "Basic cnVubmVy" });
    expect(JSON.parse(String(init?.body))).toEqual(access);
  });

  it("forwards x-admin-secret and preserves the isAdmin verdict from de-koi-server", async () => {
    const req = {
      method: "POST",
      socket: { remoteAddress: "172.18.0.3" },
      rawHeaders: ["X-Admin-Secret", "top-secret", "Cookie", "ignored=1", "X-Marinara-CSRF", "1"],
    } as unknown as http.IncomingMessage;

    expect(runnerAccessRequest(req)).toEqual({
      peer: "172.18.0.3",
      method: "POST",
      headers: [
        ["x-admin-secret", "top-secret"],
        ["x-marinara-csrf", "1"],
      ],
    });

    await expect(
      checkRunnerAccess("http://127.0.0.1:8787", null, access, answering(200, { allowed: true, isAdmin: false })),
    ).resolves.toEqual({ allowed: true, isAdmin: false });
    await expect(
      checkRunnerAccess("http://127.0.0.1:8787", null, access, answering(200, { allowed: true, isAdmin: true })),
    ).resolves.toEqual({ allowed: true, isAdmin: true });
  });

  it("passes on de-koi-server's refusal", async () => {
    const verdict = await checkRunnerAccess(
      "http://127.0.0.1:8787",
      null,
      access,
      answering(200, {
        allowed: false,
        status: 401,
        code: "authentication_required",
        message: "Authentication required",
      }),
    );
    expect(verdict).toEqual({ allowed: false, status: 401, message: "Authentication required" });
  });

  it("refuses when de-koi-server can't be reached, errors, or gives no verdict", async () => {
    const unreachable = vi.fn<typeof fetch>(async () => {
      throw new TypeError("fetch failed");
    });
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const fetchImpl of [unreachable, answering(404, { code: "not_found" }), answering(200, { ok: true })]) {
      const verdict = await checkRunnerAccess("http://127.0.0.1:8787", null, access, fetchImpl);
      expect(verdict).toMatchObject({ allowed: false, status: 503 });
    }
    quiet.mockRestore();
  });
});
