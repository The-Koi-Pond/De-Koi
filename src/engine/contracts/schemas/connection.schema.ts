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
  name: z.string().trim().min(1).max(200),
  provider: apiProviderSchema,
  baseUrl: z.string().default(""),
  apiKey: z.string().default(""),
  model: z.string().default(""),
  maxContext: z.number().int().min(0).default(128000),
  maxParallelJobs: z.number().int().min(1).max(16).default(1),
  enableCaching: z.boolean().default(false),
  cachingAtDepth: z.number().int().min(0).max(100).default(5),
  claudeFastMode: z.boolean().default(false),
  isDefault: z.boolean().default(false),
  useForRandom: z.boolean().default(false),
  defaultForAgents: z.boolean().default(false),
  embeddingModel: z.string().nullable().optional(),
  embeddingBaseUrl: z.string().nullable().optional(),
  embeddingConnectionId: z.string().nullable().optional(),
  promptPresetId: z.string().nullable().optional(),
  openrouterProvider: z.string().nullable().optional(),
  imageGenerationSource: z.string().nullable().optional(),
  imageService: z.string().nullable().optional(),
  comfyuiWorkflow: z.string().nullable().optional(),
  imageEndpointId: z.string().nullable().optional(),
  maxTokensOverride: z.number().int().positive().nullable().optional(),
  useOwnSamplingSettings: z.boolean().optional(),
  imagePath: z.string().nullable().optional(),
});

export const updateConnectionSchema = patchSchema(createConnectionSchema).extend({
  folderId: z.string().nullable().optional(),
  sortOrder: z.number().int().optional(),
  enabled: z.boolean().optional(),
  imageFilePath: z.string().nullable().optional(),
  imageFilename: z.string().nullable().optional(),
  imageUpdatedAt: z.string().nullable().optional(),
  defaultParameters: z.record(z.string(), z.unknown()).nullable().optional(),
  capabilities: z.record(z.string(), z.unknown()).nullable().optional(),
  providerMetadata: z.record(z.string(), z.unknown()).nullable().optional(),
});

export type CreateConnectionInput = z.input<typeof createConnectionSchema>;
export type UpdateConnectionInput = z.infer<typeof updateConnectionSchema>;
