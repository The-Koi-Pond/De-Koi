import { describe, expect, it } from "vitest";
import { generationParameterSources, mergeStoredGenerationParameters } from "./generate-route-utils";
import { generationInfoFromVisibleParameters, providerVisibleLlmParameters } from "./provider-visible-parameters";
import { resolveRecommendedGenerationProfile } from "./recommended-generation-profile";

describe("providerVisibleLlmParameters", () => {
  it("shows the lowest Claude Code effort when a Claude Subscription request asks for none", () => {
    const connection = { provider: "claude_subscription", model: "claude-opus-5-5" };
    expect(providerVisibleLlmParameters(connection, { reasoningEffort: "none" })).toMatchObject({
      reasoningEffort: "low",
    });
    expect(providerVisibleLlmParameters(connection, { reasoningEffort: "high" })).toMatchObject({
      reasoningEffort: "high",
    });
  });

  it("shows only the Claude Subscription settings Claude Code actually uses", () => {
    const connection = { provider: "claude_subscription", model: "claude-opus-5-5", maxTokensOverride: 2048 };
    const visible = providerVisibleLlmParameters(connection, {
      maxTokens: 4096,
      temperature: 0.9,
      topP: 0.95,
      topK: 40,
      frequencyPenalty: 0.2,
      stop: ["\nUser:"],
      reasoningEffort: "medium",
      showThoughts: true,
      maxContext: 200_000,
      _marinara: { chatId: "chat-1" },
    });

    expect(visible).toEqual({
      reasoningEffort: "medium",
      showThoughts: true,
      maxContext: 200_000,
    });
    expect(generationInfoFromVisibleParameters(connection, visible)).toMatchObject({
      maxTokens: null,
      temperature: null,
      reasoningEffort: "medium",
    });
  });

  // Mirrors `anthropic_budget_thinking_body_drops_temperature_and_top_k` in the llm crate.
  it("drops temperature and top_k from Anthropic budget-thinking requests", () => {
    const connection = { provider: "anthropic", model: "claude-sonnet-4-5" };
    const sampling = {
      maxTokens: 600,
      temperature: 0.8,
      topP: 0.9,
      topK: 40,
      customParameters: { temperature: 0.4, top_k: 20 },
    };

    const thinking = providerVisibleLlmParameters(connection, { ...sampling, reasoningEffort: "low" });
    expect(thinking).toMatchObject({ thinking: { type: "enabled", budget_tokens: 1024 }, max_tokens: 1624 });
    expect(thinking).not.toHaveProperty("temperature");
    expect(thinking).not.toHaveProperty("top_k");
    expect(thinking).not.toHaveProperty("top_p");
    expect(providerVisibleLlmParameters(connection, { ...sampling, topP: 0.97, reasoningEffort: "low" })).toMatchObject(
      { top_p: 0.97 },
    );

    const plain = providerVisibleLlmParameters(connection, { ...sampling, reasoningEffort: "none" });
    expect(plain).not.toHaveProperty("thinking");
    expect(plain).toMatchObject({ temperature: 0.8, top_k: 40 });
  });

  // Mirrors `openai_responses_body_strips_sampling_while_reasoning` in the llm crate.
  it("drops OpenAI Responses sampling settings while the model reasons", () => {
    const sampling = {
      temperature: 0.8,
      topP: 0.9,
      customParameters: { temperature: 0.4, top_p: 0.5, top_logprobs: 3 },
    };
    const visible = (model: string, reasoningEffort?: string) =>
      providerVisibleLlmParameters(
        { provider: "openai", model },
        reasoningEffort ? { ...sampling, reasoningEffort } : sampling,
      );

    for (const body of [
      visible("gpt-5.2", "medium"),
      visible("gpt-5"),
      visible("o4-mini"),
      visible("gpt-5.1-codex"),
      providerVisibleLlmParameters({ provider: "openai_chatgpt", model: "gpt-5.2" }, sampling),
    ]) {
      expect(body).not.toHaveProperty("temperature");
      expect(body).not.toHaveProperty("top_p");
      expect(body).not.toHaveProperty("top_logprobs");
    }
    for (const body of [visible("gpt-5.2", "none"), visible("gpt-5.1")]) {
      expect(body).toMatchObject({ temperature: 0.8, top_p: 0.9, top_logprobs: 3 });
    }
  });

  it("applies provider capability filtering after resolving a recommendation", () => {
    const recommendation = resolveRecommendedGenerationProfile({
      mode: "conversation",
      provider: "anthropic",
      model: "claude-fable-5",
      capabilities: { reasoning: true },
      maxContext: 128_000,
    });

    const visible = providerVisibleLlmParameters(
      { provider: "anthropic", model: "claude-fable-5" },
      recommendation.parameters,
    );

    expect(recommendation.parameters).toMatchObject({
      temperature: 0.7,
      topP: 0.95,
      reasoningEffort: "low",
    });
    expect(visible).not.toHaveProperty("temperature");
    expect(visible).not.toHaveProperty("top_p");
    expect(visible).toMatchObject({
      thinking: { type: "adaptive", display: "summarized" },
      output_config: { effort: "low" },
    });
  });

  it("mirrors Fable adaptive Anthropic payload shaping within the provider token ceiling", () => {
    const visible = providerVisibleLlmParameters(
      {
        provider: "anthropic",
        model: "claude-fable-5",
        maxTokensOverride: 4096,
      },
      {
        maxTokens: 64000,
        reasoningEffort: "xhigh",
        temperature: 0.8,
        topP: 0.9,
        topK: 40,
      },
      { stream: true },
    );

    expect(visible).toMatchObject({
      max_tokens: 4096,
      stream: true,
      thinking: { type: "adaptive", display: "summarized" },
      output_config: { effort: "xhigh" },
    });
    expect(visible).not.toHaveProperty("temperature");
    expect(visible).not.toHaveProperty("top_p");
    expect(visible).not.toHaveProperty("top_k");
  });

  it("mirrors Mythos adaptive Anthropic payload shaping and strips sampling", () => {
    const visible = providerVisibleLlmParameters(
      {
        provider: "anthropic",
        model: "claude-mythos-5",
      },
      {
        maxTokens: 64000,
        reasoningEffort: "xhigh",
        temperature: 0.8,
        topP: 0.9,
        topK: 40,
      },
    );

    expect(visible).toMatchObject({
      max_tokens: 64000,
      thinking: { type: "adaptive", display: "summarized" },
      output_config: { effort: "xhigh" },
    });
    expect(visible).not.toHaveProperty("temperature");
    expect(visible).not.toHaveProperty("top_p");
    expect(visible).not.toHaveProperty("top_k");
  });

  it("strips sampling for Mythos behind OpenAI-compatible providers", () => {
    const visible = providerVisibleLlmParameters(
      {
        provider: "openrouter",
        model: "anthropic/claude-mythos-5",
      },
      {
        maxTokens: 4096,
        temperature: 0.8,
        topP: 0.9,
        topK: 40,
        frequencyPenalty: 0.2,
      },
    );

    expect(visible).toMatchObject({ max_tokens: 4096 });
    expect(visible).not.toHaveProperty("temperature");
    expect(visible).not.toHaveProperty("top_p");
    expect(visible).not.toHaveProperty("top_k");
    expect(visible).not.toHaveProperty("frequency_penalty");
  });

  it("mirrors the actual custom LinkAPI Claude payload instead of raw saved controls", () => {
    const connection = {
      provider: "custom",
      model: "claude-3-5-sonnet",
      baseUrl: "https://linkapi.ai/v1",
    };
    const parameters = mergeStoredGenerationParameters(
      ...generationParameterSources(
        connection,
        {},
        { mode: "roleplay", metadata: {} },
        {
          maxTokens: 8192,
          temperature: 1,
          topP: 1,
          frequencyPenalty: 0.3,
          reasoningEffort: "low",
          verbosity: "medium",
        },
      ),
    );
    const visible = providerVisibleLlmParameters(connection, parameters ?? {});

    expect(visible).toEqual({ frequency_penalty: 0.3, max_tokens: 8192, stream: false });
  });

  it("mirrors custom Gemini reasoning effort sent by the Rust transport", () => {
    const visible = providerVisibleLlmParameters(
      { provider: "custom", model: "gemini-3.5-flash" },
      { maxTokens: 8192, reasoningEffort: "low" },
    );

    expect(visible).toMatchObject({ max_tokens: 8192, reasoning_effort: "low" });
  });

  it.each(["z-ai/glm-5.2", "glm-5.1", "glm"])("strips top_k for NanoGPT GLM chat completions: %s", (model) => {
    const visible = providerVisibleLlmParameters(
      {
        provider: "nanogpt",
        model,
      },
      {
        maxTokens: 4096,
        temperature: 0.8,
        topP: 0.9,
        topK: 40,
        customParameters: { top_k: 99 },
      },
    );

    expect(visible).toMatchObject({
      max_tokens: 4096,
      temperature: 0.8,
      top_p: 0.9,
    });
    expect(visible).not.toHaveProperty("top_k");
  });

  it.each(["not-glm-model", "glm-router-test"])("keeps top_k for NanoGPT models that are not GLM ids: %s", (model) => {
    const visible = providerVisibleLlmParameters(
      {
        provider: "nanogpt",
        model,
      },
      {
        maxTokens: 4096,
        topK: 40,
      },
    );

    expect(visible).toMatchObject({
      max_tokens: 4096,
      top_k: 40,
    });
  });
  it("mirrors capped Gemini 2.5 thinking budgets for small output ceilings", () => {
    const visible = providerVisibleLlmParameters(
      {
        provider: "google",
        model: "gemini-2.5-flash",
      },
      {
        maxTokens: 512,
        reasoningEffort: "high",
      },
    );

    expect(visible).toMatchObject({
      generationConfig: {
        maxOutputTokens: 512,
        thinkingConfig: {
          thinkingBudget: 256,
          includeThoughts: true,
        },
      },
    });
  });

  it("does not emit NanoGPT caching=true from enableCaching on Gemini models", () => {
    const gemini = providerVisibleLlmParameters(
      {
        provider: "nanogpt",
        model: "google/gemini-4-helium",
        enableCaching: true,
      },
      { maxTokens: 8192 },
    );
    expect(gemini).not.toHaveProperty("caching");

    const claude = providerVisibleLlmParameters(
      {
        provider: "nanogpt",
        model: "anthropic/claude-opus-4.7",
        enableCaching: true,
      },
      { maxTokens: 8192 },
    );
    expect(claude).toMatchObject({ caching: true });
  });

  it("applies Gemini 3+ payload rules to unnumbered Gemini 4 codenames", () => {
    const google = providerVisibleLlmParameters(
      {
        provider: "google",
        model: "gemini-hydrogen",
      },
      {
        maxTokens: 8192,
        reasoningEffort: "low",
        temperature: 0.9,
        topP: 0.95,
      },
    );
    expect(google).toMatchObject({
      generationConfig: {
        maxOutputTokens: 8192,
        thinkingConfig: {
          thinkingLevel: "low",
          includeThoughts: true,
        },
      },
    });
    expect((google.generationConfig as Record<string, unknown>).temperature).toBeUndefined();
    expect((google.generationConfig as Record<string, unknown>).topP).toBeUndefined();

    const nanogpt = providerVisibleLlmParameters(
      {
        provider: "nanogpt",
        model: "google/gemini-helium",
      },
      {
        maxTokens: 8192,
        reasoningEffort: "none",
      },
    );
    expect(nanogpt).toMatchObject({ reasoning_effort: "low" });
  });
});
