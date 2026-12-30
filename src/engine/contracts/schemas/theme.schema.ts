import { z } from "zod";
import { MAX_THEME_CSS_BYTES } from "../customization-limits";
import { utf8ByteLength } from "../text-bytes";
import { patchSchema } from "./patch-schema";

const themeCssSchema = z.string().refine((value) => utf8ByteLength(value) <= MAX_THEME_CSS_BYTES, {
  message: "Theme CSS must be 256 KiB or smaller",
});

export const createThemeSchema = z.object({
  name: z.string().trim().min(1).max(200),
  css: themeCssSchema,
  isActive: z.boolean().default(false),
  installedAt: z.string().optional(),
});

export const updateThemeSchema = patchSchema(createThemeSchema).refine((data) => Object.keys(data).length > 0, {
  message: "At least one field must be provided for update",
});

export const setActiveThemeSchema = z.object({
  id: z.string().min(1).nullable(),
});

export type CreateThemeInput = z.input<typeof createThemeSchema>;
export type UpdateThemeInput = z.infer<typeof updateThemeSchema>;
export type SetActiveThemeInput = z.input<typeof setActiveThemeSchema>;
