import { describe, expect, it } from "vitest";
import { ApiError, getApiErrorRetryAfterMs, isDuplicateCreateError, parseRetryAfterMs } from "./api-errors";
import { botBrowserPath } from "./bot-browser-command-api";
import { downloadPayloadFromApiValue } from "./download-payload";
import { bytesToBase64, dataUrlToUploadPayload, fileToUploadPayload, formDataToJson } from "./file-payload";
import { ExpungeError, getExpungeFailureReceipt } from "./admin-api";
import { isRemoteCommand } from "./remote-runtime";

describe("TB-2b shared API wrappers golden contract", () => {
  it("parses ApiError helpers and Retry-After values", () => {
    const dup = new ApiError("characters/c1 already exists", 400, { retryAfterMs: 2500 });
    expect(isDuplicateCreateError(dup, "characters", "c1")).toBe(true);
    expect(isDuplicateCreateError(dup, "characters", "c2")).toBe(false);
    expect(getApiErrorRetryAfterMs(dup)).toBe(2500);
    expect(parseRetryAfterMs("3.2")).toBe(3200);
    expect(parseRetryAfterMs("")).toBeNull();
  });

  it("normalizes bot browser paths and remote command registry", () => {
    expect(botBrowserPath("chub/search?q=fox")).toBe("/bot-browser/chub/search?q=fox");
    expect(botBrowserPath("/bot-browser/chub/card")).toBe("/bot-browser/chub/card");
    expect(isRemoteCommand("storage_list")).toBe(true);
    expect(isRemoteCommand("llm_complete")).toBe(true);
    expect(isRemoteCommand("nonexistent_command_xyz")).toBe(false);
  });

  it("encodes upload payloads and enforces file size limits before reading", async () => {
    expect(bytesToBase64(new Uint8Array([72, 105]))).toBe("SGk=");
    const payload = dataUrlToUploadPayload("data:image/png;base64,SGk=", "test.png", { maxBytes: 10 });
    expect(payload.size).toBe(2);
    expect(payload.type).toBe("image/png");
    expect(() => dataUrlToUploadPayload("data:text/plain;base64,SGk=", "a.txt")).toThrow(
      "Generated banner must be an image",
    );

    const bigFile = new File(["hello world"], "big.txt", { type: "text/plain" });
    await expect(fileToUploadPayload(bigFile, { maxBytes: 3, tooLargeMessage: "too big" })).rejects.toThrow("too big");

    const form = new FormData();
    form.append("tag", "one");
    form.append("tag", "two");
    form.append("file", new File(["hi"], "hi.txt", { type: "text/plain" }));
    const json = await formDataToJson(form, { maxBytes: 100 });
    expect(json.tag).toEqual(["one", "two"]);
    expect((json.file as { base64: string }).base64).toBe("aGk=");
  });

  it("builds download payloads from base64 with normalized export reports and JSON fallback", () => {
    const bin = downloadPayloadFromApiValue(
      {
        base64: "SGk=",
        contentType: "image/png",
        filename: "hero.png",
        report: {
          included: [{ character: "A", asset: "avatar" }],
          skipped: [{ character: "A", asset: "video", reason: "unsupported" }],
        },
      },
      "fallback.json",
    );
    expect(bin.filename).toBe("hero.png");
    expect(bin.blob.type).toBe("image/png");
    expect(bin.report?.included).toHaveLength(1);
    expect(bin.report?.skipped[0].reason).toBe("unsupported");

    const json = downloadPayloadFromApiValue({ ok: true }, "data.json");
    expect(json.filename).toBe("data.json");
    expect(json.blob.type).toBe("application/json");
  });

  it("extracts structured ExpungeFailureReceipt from ExpungeError and ApiError", () => {
    const receipt = {
      success: false as const,
      requestedScopes: ["chats"],
      completedScopes: [],
      remainingScopes: ["chats"],
      failedScope: "chats",
      clearedCollections: [],
      cause: { code: "io_error", message: "disk full" },
    };
    const err = new ExpungeError("disk full", 500, receipt);
    expect(getExpungeFailureReceipt(err)).toEqual(receipt);
    const wrapped = new ApiError("disk full", 500, { details: receipt });
    expect(getExpungeFailureReceipt(wrapped)).toEqual(receipt);
  });
});
