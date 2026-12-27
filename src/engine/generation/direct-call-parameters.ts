import type { GenerationParameters } from "../contracts/types/prompt";
import { inheritedGenerationParameters, RAW_PARAMETER_ALIASES } from "./generate-route-utils";
import { isRecord } from "../shared/value-readers";

function isSet(parameters: Record<string, unknown>, aliases: readonly string[]): boolean {
  const containers = [parameters, parameters.customParameters, parameters.custom_params].filter(isRecord);
  return containers.some((container) => aliases.some((alias) => container[alias] !== undefined));
}

/**
 * Direct model calls (helpers that call the gateway themselves) get the connection's sampling and reasoning
 * settings, worked out by the chat path's rules for the conversation profile with no chat and no preset.
 * Only absent keys are added; the call's own keys, and every raw key it sends, stay as they are.
 * Lengths, prefills and custom parameters are never inherited: helpers set their own and need clean output.
 */
export function withInheritedConnectionParameters(
  connection: Record<string, unknown>,
  parameters: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  const inherited = inheritedGenerationParameters(connection, null);
  if (!inherited) return parameters;
  const own = parameters ?? {};
  const added: Record<string, unknown> = {};
  // Only the keys with raw aliases are inherited; every alias counts as already set.
  for (const [key, aliases] of Object.entries(RAW_PARAMETER_ALIASES)) {
    const value = inherited[key as keyof GenerationParameters];
    if (value !== undefined && !isSet(own, aliases)) added[key] = value;
  }
  return Object.keys(added).length > 0 ? { ...own, ...added } : parameters;
}
