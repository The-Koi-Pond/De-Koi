import { z } from "zod";

export const appSettingsUpdateSchema = z.object({
  value: z.unknown(),
});

export const appSettingsResponseSchema = z.object({
  value: z.unknown().default(null),
});

export type AppSettingsUpdateInput = z.infer<typeof appSettingsUpdateSchema>;
export type AppSettingsResponse = z.infer<typeof appSettingsResponseSchema>;
