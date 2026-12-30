import { z } from "zod";
import { MAX_EXTENSION_CSS_BYTES } from "../customization-limits";
import { utf8ByteLength } from "../text-bytes";
import { patchSchema } from "./patch-schema";

const MAX_EXTENSION_JS_BYTES = 1024 * 1024;

const extensionCssSchema = z.string().refine((value) => utf8ByteLength(value) <= MAX_EXTENSION_CSS_BYTES, {
  message: "Extension CSS must be 256 KiB or smaller",
});

const extensionJsSchema = z.string().refine((value) => utf8ByteLength(value) <= MAX_EXTENSION_JS_BYTES, {
  message: "Extension JS must be 1 MiB or smaller",
});

const extensionPermissionSchema = z.enum([
  "ui:styles",
  "ui:settings",
  "ui:overlay",
  "ui:messages",
  "storage:plugin-memory",
  "runtime:dom",
  "prompt:read",
  "generation:request",
]);

const extensionUiSlotSchema = z.enum(["settings", "overlay", "messages", "theme"]);

export const createExtensionSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().default(""),
  css: extensionCssSchema.nullable().optional(),
  js: extensionJsSchema.nullable().optional(),
  enabled: z.boolean().default(true),
  installedAt: z.string().optional(),
  packageId: z.string().nullable().optional(),
  packageVersion: z.string().nullable().optional(),
  manifestVersion: z.number().int().nullable().optional(),
  compatibility: z
    .object({
      deKoi: z.string().optional(),
    })
    .nullable()
    .optional(),
  permissions: z.array(extensionPermissionSchema).optional(),
  uiContributions: z
    .object({
      slots: z.array(extensionUiSlotSchema).optional(),
    })
    .nullable()
    .optional(),
  source: z.string().nullable().optional(),
  storageNamespaceId: z.string().nullable().optional(),
});

export const updateExtensionSchema = patchSchema(createExtensionSchema).refine((data) => Object.keys(data).length > 0, {
  message: "At least one field must be provided for update",
});

export type CreateExtensionInput = z.input<typeof createExtensionSchema>;
export type UpdateExtensionInput = z.infer<typeof updateExtensionSchema>;
