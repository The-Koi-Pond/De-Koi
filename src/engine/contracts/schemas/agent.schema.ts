import { z } from "zod";
import {
  MAX_CUSTOM_AGENT_ACTIVATION_SCAN_DEPTH,
  normalizeCustomAgentActivationKeywords,
  normalizeCustomAgentActivationScanDepth,
} from "../constants/agent-activation";
import { patchSchema } from "./patch-schema";

const activationKeywordsSchema = z.preprocess(normalizeCustomAgentActivationKeywords, z.array(z.string()));

const activationScanDepthSchema = z.preprocess(
  normalizeCustomAgentActivationScanDepth,
  z.number().int().min(1).max(MAX_CUSTOM_AGENT_ACTIVATION_SCAN_DEPTH),
);

const agentSettingsSchema = z
  .object({
    activationKeywords: activationKeywordsSchema.optional(),
    activationScanDepth: activationScanDepthSchema.optional(),
  })
  .passthrough();

export const createAgentConfigSchema = z.object({
  type: z.string().min(1).max(120),
  name: z.string().min(1).max(200),
  description: z.string().default(""),
  credit: z.string().default(""),
  imagePath: z.string().nullable().default(null),
  phase: z.enum(["pre_generation", "parallel", "post_processing"]),
  enabled: z.boolean().default(true),
  connectionId: z.string().nullable().default(null),
  resultType: z.string().optional(),
  promptTemplate: z.string().default(""),
  settings: agentSettingsSchema.prefault({}),
});

export const updateAgentConfigSchema = patchSchema(createAgentConfigSchema);

export type CreateAgentConfigInput = z.infer<typeof createAgentConfigSchema>;
export type UpdateAgentConfigInput = z.infer<typeof updateAgentConfigSchema>;
