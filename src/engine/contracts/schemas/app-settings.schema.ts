import { z } from "zod";

export const appSettingsUpdateSchema = z.object({
  value: z.unknown().optional(),
});

export const appSettingsResponseSchema = z
  .object({
    value: z.unknown().nullable().default(null),
  })
  .passthrough();

export type AppSettingsUpdateInput = z.infer<typeof appSettingsUpdateSchema>;
export type AppSettingsResponse = z.infer<typeof appSettingsResponseSchema>;
