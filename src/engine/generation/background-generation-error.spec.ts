import { describe, expect, it } from "vitest";

import { isOutOfCreditError, isTerminalBackgroundGenerationError } from "./background-generation-error";

const NANO_GPT_402 =
  "Provider returned HTTP 402 Payment Required: Claude Haiku 5.5 is not included in your subscription, so it is billed from your balance. Insufficient USD balance. Available 0.000329 USD, required 0.000645 USD.";

describe("isOutOfCreditError", () => {
  it("spots an empty account by status or provider wording", () => {
    expect(isOutOfCreditError(new Error(NANO_GPT_402))).toBe(true);
    expect(isOutOfCreditError(NANO_GPT_402)).toBe(true);
    expect(isOutOfCreditError({ status: 402, message: "Payment Required" })).toBe(true);
    expect(isOutOfCreditError(new Error("Provider returned HTTP 429: insufficient_quota"))).toBe(true);
    expect(isOutOfCreditError(new Error("This request requires more credits. Insufficient credits."))).toBe(true);
  });

  it("leaves other failures alone", () => {
    expect(isOutOfCreditError(new Error("Provider returned HTTP 401 Unauthorized"))).toBe(false);
    expect(isOutOfCreditError(new Error("Provider returned HTTP 429: rate limited"))).toBe(false);
    expect(isOutOfCreditError("network connection reset")).toBe(false);
    expect(isOutOfCreditError(null)).toBe(false);
  });
});

describe("isTerminalBackgroundGenerationError", () => {
  it.each([400, 401, 403, 404])("treats explicit HTTP %s failures as terminal", (status) => {
    expect(isTerminalBackgroundGenerationError({ status, message: "provider rejected request" })).toBe(true);
    expect(isTerminalBackgroundGenerationError(new Error(`Provider returned HTTP ${status}: invalid request`))).toBe(
      true,
    );
  });

  it.each([0, 408, 409, 429, 500, 502, 503, 504])("keeps HTTP %s failures retryable", (status) => {
    expect(isTerminalBackgroundGenerationError({ status, message: "temporary provider failure" })).toBe(false);
  });

  it("keeps unknown failures retryable", () => {
    expect(isTerminalBackgroundGenerationError(new Error("network connection reset"))).toBe(false);
  });
});
