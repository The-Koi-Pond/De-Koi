import { describe, expect, it } from "vitest";

import { withInheritedConnectionParameters } from "./direct-call-parameters";

// Durable: every helper call relies on this merge, and a regression silently drops the user's settings.
describe("direct call parameter inheritance", () => {
  const gemini = {
    provider: "google",
    model: "gemini-3-pro",
    maxContext: 1_000_000,
    capabilities: { reasoning: true },
    defaultParameters: {
      temperature: 0.9,
      reasoningEffort: "low",
      verbosity: "high",
      maxTokens: 4000,
      assistantPrefill: "{",
      customParameters: { safety: "off" },
      customThinkingTags: [{ start: "<t>", end: "</t>" }],
    },
  };

  it("fills absent reasoning effort and verbosity from the connection defaults", () => {
    const ownSampling = { ...gemini, useOwnSamplingSettings: true };
    expect(withInheritedConnectionParameters(ownSampling, { maxTokens: 8192 })).toEqual({
      maxTokens: 8192,
      temperature: 0.9,
      reasoningEffort: "low",
      verbosity: "high",
    });
  });

  it("layers the conversation profile's recommended values over the defaults, as the chat path does", () => {
    expect(withInheritedConnectionParameters(gemini, {})).toEqual({
      temperature: 0.7,
      topP: 0.95,
      reasoningEffort: "low",
      verbosity: "medium",
    });
  });

  it("keeps the call's own keys, including temperature 0 and raw keys the schema would drop", () => {
    const parameters = { temperature: 0, responseFormat: { type: "json_object" }, max_tokens: 300, stop: ["\n"] };
    const original = structuredClone(parameters);
    expect(withInheritedConnectionParameters(gemini, parameters)).toEqual({
      ...parameters,
      topP: 0.95,
      reasoningEffort: "low",
      verbosity: "medium",
    });
    expect(parameters).toEqual(original);
  });

  it("treats snake_case and custom-parameter spellings as already set", () => {
    const result = withInheritedConnectionParameters(gemini, {
      reasoning_effort: "high",
      top_p: 0.5,
      customParameters: { verbosity: "low" },
    });
    expect(result).not.toHaveProperty("reasoningEffort");
    expect(result).not.toHaveProperty("topP");
    expect(result).not.toHaveProperty("verbosity");
    expect(result).toMatchObject({ temperature: 0.7 });
  });

  it("inherits exactly the eight sampling and reasoning keys, never lengths, prefills or custom parameters", () => {
    const whitelisted = {
      temperature: 0.9,
      topP: 0.8,
      topK: 40,
      frequencyPenalty: 0.1,
      presencePenalty: 0.2,
      reasoningEffort: "low",
      verbosity: "high",
      serviceTier: "flex",
    };
    const everything = {
      ...gemini,
      useOwnSamplingSettings: true,
      defaultParameters: { ...gemini.defaultParameters, ...whitelisted, stopSequences: ["END"] },
    };
    expect(withInheritedConnectionParameters(everything, undefined)).toEqual(whitelisted);

    const snakeCase = { top_k: 1, frequency_penalty: 0, presence_penalty: 0, service_tier: "auto" };
    expect(withInheritedConnectionParameters(everything, snakeCase)).toEqual({
      ...snakeCase,
      temperature: 0.9,
      topP: 0.8,
      reasoningEffort: "low",
      verbosity: "high",
    });
  });

  it("does not add a parameter the model's profile suppresses", () => {
    const linkApiGemini = {
      provider: "custom",
      baseUrl: "https://linkapi.ai/v1",
      model: "gemini-3.5-pro",
      defaultParameters: { temperature: 1.2, topP: 0.8 },
    };
    expect(withInheritedConnectionParameters(linkApiGemini, {})).toEqual({
      reasoningEffort: "low",
      verbosity: "medium",
    });
  });

  it("leaves recommended values out when the connection uses its own sampling settings", () => {
    const ownSampling = { ...gemini, defaultParameters: { verbosity: "high" }, useOwnSamplingSettings: true };
    expect(withInheritedConnectionParameters(ownSampling, {})).toEqual({ verbosity: "high" });
  });

  it("returns the request's parameters untouched when nothing is inherited", () => {
    const parameters = { maxTokens: 10 };
    const bare = { provider: "custom", useOwnSamplingSettings: true };
    expect(withInheritedConnectionParameters(bare, parameters)).toBe(parameters);
  });
});
