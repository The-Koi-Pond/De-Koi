import { z } from "zod";

import { MAX_EXTENSION_CSS_BYTES } from "../customization-limits";
import { utf8ByteLength } from "../text-bytes";

export { MAX_EXTENSION_CSS_BYTES };

const MAX_EXTENSION_JS_BYTES = 1024 * 1024;

const extensionCssSchema = z.string().refine((css) => utf8ByteLength(css) <= MAX_EXTENSION_CSS_BYTES, {
  message: `CSS must be at most ${MAX_EXTENSION_CSS_BYTES} bytes`,
});

const extensionJsSchema = z.string().refine((js) => utf8ByteLength(js) <= MAX_EXTENSION_JS_BYTES, {
  message: `JS must be at most ${MAX_EXTENSION_JS_BYTES} bytes`,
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

const manifestMetadataFields = {
  packageId: z
    .string()
    .regex(/^[a-z0-9][a-z0-9._-]{0,95}$/i)
    .optional(),
  packageVersion: z.string().min(1).max(80).optional(),
  manifestVersion: z.literal(1).optional(),
  compatibility: z
    .object({
      deKoi: z.string().min(1).max(80).optional(),
    })
    .strict()
    .nullable()
    .optional(),
  permissions: z.array(extensionPermissionSchema).max(16).optional(),
  uiContributions: z
    .object({
      slots: z.array(extensionUiSlotSchema).max(12).optional(),
    })
    .strict()
    .nullable()
    .optional(),
  source: z.enum(["file", "package", "profile"]).optional(),
};

export const createExtensionSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(2000).default(""),
  css: extensionCssSchema.nullable().optional(),
  js: extensionJsSchema.nullable().optional(),
  enabled: z.boolean().optional(),
  installedAt: z.string().datetime().optional(),
  ...manifestMetadataFields,
});

export const updateExtensionSchema = z
  .object({
    name: z.string().min(1).max(200).optional(),
    description: z.string().max(2000).optional(),
    css: extensionCssSchema.nullable().optional(),
    js: extensionJsSchema.nullable().optional(),
    enabled: z.boolean().optional(),
    ...manifestMetadataFields,
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Must update at least one field",
  });

export type CreateExtensionInput = z.infer<typeof createExtensionSchema>;
export type UpdateExtensionInput = z.infer<typeof updateExtensionSchema>;
