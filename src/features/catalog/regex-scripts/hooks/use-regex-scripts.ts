import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createRegexScriptSchema,
  reorderRegexScriptsSchema,
  updateRegexScriptSchema,
  type CreateRegexScriptInput,
  type UpdateRegexScriptInput,
} from "../../../../engine/contracts/schemas/regex.schema";
import { regexScriptApi } from "../../../../shared/api/regex-script-api";
import { storageApi } from "../../../../shared/api/storage-api";
import { useMutation } from "../../../../shared/hooks/use-mutation";
import { useEnabledToggleMutation } from "../../lib/use-enabled-toggle-mutation";
import { filterRegexScriptsByCharacterIds } from "../lib/regex-script-filter";

const REGEX_SCRIPT_KEYS = {
  all: ["regex-scripts"] as const,
};

export interface RegexScriptRow {
  id: string;
  characterId: string | null;
  targetCharacterIds?: string[];
  name: string;
  enabled: boolean | string;
  findRegex: string;
  replaceString: string;
  trimStrings: string[];
  placement: string[];
  flags: string;
  promptOnly: boolean | string;
  applyMode?: string;
  order: number;
  sortOrder?: number;
  minDepth: number | null;
  maxDepth: number | null;
  createdAt: string;
  updatedAt: string;
}

export function useRegexScripts(characterIds?: string[]) {
  return useQuery({
    queryKey: characterIds ? [...REGEX_SCRIPT_KEYS.all, ...characterIds] : REGEX_SCRIPT_KEYS.all,
    queryFn: async () => {
      const scripts = await storageApi.list<RegexScriptRow>("regex-scripts");
      return filterRegexScriptsByCharacterIds(scripts, characterIds);
    },
    staleTime: 30 * 60_000,
    gcTime: 60 * 60_000,
    refetchOnWindowFocus: false,
  });
}

export function useCreateRegexScript() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateRegexScriptInput | Record<string, unknown>) =>
      storageApi.create<RegexScriptRow>("regex-scripts", createRegexScriptSchema.parse(data)),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: REGEX_SCRIPT_KEYS.all });
    },
  });
}

export function useUpdateRegexScript() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: string } & (UpdateRegexScriptInput | Record<string, unknown>)) =>
      storageApi.update<RegexScriptRow>("regex-scripts", id, updateRegexScriptSchema.parse(data)),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: REGEX_SCRIPT_KEYS.all });
    },
  });
}

export function useSetRegexScriptEnabled() {
  return useEnabledToggleMutation({
    mutationKey: ["regex-scripts", "enabled"],
    queryKey: REGEX_SCRIPT_KEYS.all,
    update: (id, enabled) => storageApi.update("regex-scripts", id, updateRegexScriptSchema.parse({ enabled })),
    errorMessage: "Couldn't update regex script state. Try again.",
  });
}

export function useReorderRegexScripts() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (scriptIds: string[]) => {
      const { scriptIds: validatedIds } = reorderRegexScriptsSchema.parse({ scriptIds });
      return regexScriptApi.reorder<RegexScriptRow>(validatedIds);
    },
    onSuccess: (reordered) => {
      if (Array.isArray(reordered)) {
        qc.setQueryData<RegexScriptRow[]>(REGEX_SCRIPT_KEYS.all, reordered);
      }
      void qc.invalidateQueries({ queryKey: REGEX_SCRIPT_KEYS.all });
    },
  });
}

export function useDeleteRegexScript() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => storageApi.delete("regex-scripts", id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: REGEX_SCRIPT_KEYS.all });
    },
  });
}
