import { z } from "zod";

import { patchSchema } from "./patch-schema";

export const apiProviderSchema = z.enum([
  "openai",
  "openai_chatgpt",
  "anthropic",
  "claude_subscription",
  "google",
  "google_ai_plan",
  "google_vertex",
  "mistral",
  "cohere",
  "openrouter",
  "nanogpt",
  "xai",
  "custom",
  "image_generation",
]);

export const createConnectionSchema = z.object({
  name: z.string().min(1).max(200),
  provider: apiProviderSchema,
  baseUrl: z.union([z.string().url(), z.literal("")]).default(""),
  apiKey: z.string().default(""),
  model: z.string().default(""),
  maxContext: z.number().int().min(1).default(128000),
  isDefault: z.boolean().default(false),
  useForRandom: z.boolean().default(false),
  defaultForAgents: z.boolean().default(false),
  enableCaching: z.boolean().default(false),
  claudeFastMode: z.boolean().default(false),
  useOwnSamplingSettings: z.boolean().default(false),
  imagePath: z.string().nullable().default(null),
  cachingAtDepth: z.number().int().min(0).default(5),
  embeddingModel: z.string().default(""),
  embeddingBaseUrl: z.union([z.string().url(), z.literal("")]).default(""),
  embeddingConnectionId: z.string().nullable().default(null),
  openrouterProvider: z.string().nullable().default(null),
  imageGenerationSource: z.string().nullable().default(null),
  comfyuiWorkflow: z.string().nullable().default(null),
  imageService: z.string().nullable().default(null),
  imageEndpointId: z.string().nullable().default(null),
  promptPresetId: z.string().nullable().default(null),
  maxTokensOverride: z.number().int().min(1).nullable().default(null),
  maxParallelJobs: z.number().int().min(1).max(16).default(1),
});

export const updateConnectionSchema = patchSchema(
  createConnectionSchema.extend({
    folderId: z.string().nullable(),
    sortOrder: z.number().int(),
    enabled: z.boolean(),
    imageFilePath: z.string().nullable(),
    imageFilename: z.string().nullable(),
    imageUpdatedAt: z.string().nullable(),
    defaultParameters: z.record(z.string(), z.unknown()).nullable(),
    capabilities: z.record(z.string(), z.unknown()).nullable(),
    providerMetadata: z.record(z.string(), z.unknown()).nullable(),
  }),
);

export type CreateConnectionInput = z.infer<typeof createConnectionSchema>;
export type UpdateConnectionInput = z.infer<typeof updateConnectionSchema>;
