import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createChoiceBlockSchema,
  createPromptGroupSchema,
  createPromptSectionSchema,
  updateChoiceBlockSchema,
  updatePromptGroupSchema,
  updatePromptPresetSchema,
  updatePromptSectionSchema,
} from "../../../../engine/contracts/schemas/prompt.schema";
import type { ChoiceBlock, PromptGroup, PromptPreset, PromptSection } from "../../../../engine/contracts/types/prompt";
import { boolish } from "../../../../engine/generation/runtime-records";
import { promptNestedApi } from "../../../../shared/api/prompt-nested-api";
import { promptPresetApi } from "../../../../shared/api/prompt-preset-api";
import { storageApi } from "../../../../shared/api/storage-api";
import { storageCommandsApi } from "../../../../shared/api/storage-commands-api";
import { useMutation } from "../../../../shared/hooks/use-mutation";
import { presetKeys } from "../query-keys";

export { presetKeys } from "../query-keys";

export type PromptPresetSummary = Pick<
  PromptPreset,
  "id" | "name" | "description" | "wrapFormat" | "isDefault" | "author" | "folderId" | "sectionOrder"
> & {
  default?: boolean;
};

export interface PresetFullData {
  preset: PromptPreset;
  sections: PromptSection[];
  groups: PromptGroup[];
  choiceBlocks: ChoiceBlock[];
}

const PRESET_SUMMARY_OPTIONS = {
  fields: ["id", "name", "description", "wrapFormat", "isDefault", "default", "author", "folderId", "sectionOrder"],
};

type PresetOrderField = "groupOrder" | "sectionOrder" | "variableOrder";
type PresetWithVariableOrder = PromptPreset & { variableOrder?: string[] };

const presetOrderQueues = new Map<string, Promise<void>>();

function enqueuePresetOrderAppend(presetId: string, orderField: PresetOrderField, newId: string): Promise<void> {
  const runTask = async () => {
    const preset = await storageApi.get<PresetWithVariableOrder>("prompts", presetId);
    if (!preset) return;
    const existing = preset[orderField];
    const currentOrder = Array.isArray(existing) ? existing : [];
    if (currentOrder.includes(newId)) return;
    await storageApi.update(
      "prompts",
      presetId,
      updatePromptPresetSchema.parse({ [orderField]: [...currentOrder, newId] }),
    );
  };
  const previous = presetOrderQueues.get(presetId);
  const next = previous ? previous.then(runTask, runTask) : runTask();
  presetOrderQueues.set(presetId, next);
  void next.then(
    () => {
      if (presetOrderQueues.get(presetId) === next) {
        presetOrderQueues.delete(presetId);
      }
    },
    () => {
      if (presetOrderQueues.get(presetId) === next) {
        presetOrderQueues.delete(presetId);
      }
    },
  );
  return next;
}

export function usePresets() {
  return useQuery({
    queryKey: presetKeys.list(),
    queryFn: () => storageApi.list<PromptPreset>("prompts"),
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
}

export function usePresetSummaries() {
  return useQuery({
    queryKey: [...presetKeys.list(), "summaries"],
    queryFn: () => storageApi.list<PromptPresetSummary>("prompts", PRESET_SUMMARY_OPTIONS),
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
}

export function usePresetFull(id: string | null) {
  return useQuery({
    queryKey: presetKeys.full(id ?? ""),
    queryFn: async (): Promise<PresetFullData> => {
      const preset = await storageApi.get<PromptPreset>("prompts", id!);
      if (!preset) {
        throw new Error("Preset not found");
      }
      const [sections, groups, choiceBlocks] = await Promise.all([
        storageApi.list<PromptSection>("prompt-sections", { filters: { presetId: id! } }),
        storageApi.list<PromptGroup>("prompt-groups", { filters: { presetId: id! } }),
        storageApi.list<ChoiceBlock>("prompt-variables", { filters: { presetId: id! } }),
      ]);
      return { preset, sections, groups, choiceBlocks };
    },
    enabled: !!id,
    staleTime: 5 * 60_000,
    refetchOnMount: "always",
  });
}

export function useDefaultPresetSummary() {
  return useQuery({
    queryKey: presetKeys.defaultSummary(),
    queryFn: async (): Promise<PromptPresetSummary | null> => {
      const presets = await storageApi.list<PromptPresetSummary>("prompts", PRESET_SUMMARY_OPTIONS);
      return presets.find((preset) => boolish(preset.isDefault ?? preset.default, false)) ?? null;
    },
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
}

export function useUpdatePreset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: string } & Record<string, unknown>) =>
      storageApi.update<PromptPreset>("prompts", id, updatePromptPresetSchema.parse(data)),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: presetKeys.full(vars.id) });
      qc.invalidateQueries({ queryKey: presetKeys.list() });
      qc.invalidateQueries({ queryKey: presetKeys.default() });
    },
  });
}

export function useDeletePreset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => storageApi.delete("prompts", id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: presetKeys.all });
    },
  });
}

export function useDuplicatePreset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => storageCommandsApi.duplicate<PromptPreset>("prompts", id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: presetKeys.all });
    },
  });
}

export function useSetDefaultPreset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => promptPresetApi.setDefault(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: presetKeys.all });
    },
  });
}

export function useCreateGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: { presetId: string } & Record<string, unknown>) => {
      const created = await storageApi.create<PromptGroup>("prompt-groups", createPromptGroupSchema.parse(data));
      if (typeof created?.id === "string" && created.id) {
        await enqueuePresetOrderAppend(data.presetId, "groupOrder", created.id);
      }
      return created;
    },
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: presetKeys.full(vars.presetId) });
    },
  });
}

export function useUpdateGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      presetId: _presetId,
      groupId,
      ...data
    }: { presetId: string; groupId: string } & Record<string, unknown>) =>
      storageApi.update<PromptGroup>("prompt-groups", groupId, updatePromptGroupSchema.parse(data)),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: presetKeys.full(vars.presetId) });
    },
  });
}

export function useDeleteGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ groupId }: { presetId: string; groupId: string }) => storageApi.delete("prompt-groups", groupId),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: presetKeys.full(vars.presetId) });
    },
  });
}

export function useCreateSection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: { presetId: string } & Record<string, unknown>) => {
      const created = await storageApi.create<PromptSection>("prompt-sections", createPromptSectionSchema.parse(data));
      if (typeof created?.id === "string" && created.id) {
        await enqueuePresetOrderAppend(data.presetId, "sectionOrder", created.id);
      }
      return created;
    },
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: presetKeys.full(vars.presetId) });
      qc.invalidateQueries({ queryKey: presetKeys.list() });
    },
  });
}

export function useUpdateSection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      presetId: _presetId,
      sectionId,
      ...data
    }: { presetId: string; sectionId: string } & Record<string, unknown>) =>
      storageApi.update<PromptSection>("prompt-sections", sectionId, updatePromptSectionSchema.parse(data)),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: presetKeys.full(vars.presetId) });
    },
  });
}

export function useDeleteSection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ sectionId }: { presetId: string; sectionId: string }) =>
      storageApi.delete("prompt-sections", sectionId),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: presetKeys.full(vars.presetId) });
      qc.invalidateQueries({ queryKey: presetKeys.list() });
    },
  });
}

export function useReorderSections() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ presetId, sectionIds }: { presetId: string; sectionIds: string[] }) =>
      promptNestedApi.reorder<PromptSection>({ presetId, kind: "sections", ids: sectionIds }),
    onMutate: async ({ presetId, sectionIds }) => {
      await qc.cancelQueries({ queryKey: presetKeys.full(presetId) });
      const previous = qc.getQueryData<PresetFullData>(presetKeys.full(presetId));
      if (previous) {
        qc.setQueryData<PresetFullData>(presetKeys.full(presetId), {
          ...previous,
          preset: {
            ...previous.preset,
            sectionOrder: sectionIds,
          },
        });
      }
      return { previous };
    },
    onError: (_error, vars, context) => {
      if (context?.previous) {
        qc.setQueryData(presetKeys.full(vars.presetId), context.previous);
      }
    },
    onSettled: (_data, _error, vars) => {
      qc.invalidateQueries({ queryKey: presetKeys.full(vars.presetId) });
    },
  });
}

export function useCreateVariable() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: { presetId: string } & Record<string, unknown>) => {
      const created = await storageApi.create<ChoiceBlock>("prompt-variables", createChoiceBlockSchema.parse(data));
      if (typeof created?.id === "string" && created.id) {
        await enqueuePresetOrderAppend(data.presetId, "variableOrder", created.id);
      }
      return created;
    },
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: presetKeys.full(vars.presetId) });
    },
  });
}

export function useUpdateVariable() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      presetId: _presetId,
      variableId,
      ...data
    }: { presetId: string; variableId: string } & Record<string, unknown>) =>
      storageApi.update<ChoiceBlock>("prompt-variables", variableId, updateChoiceBlockSchema.parse(data)),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: presetKeys.full(vars.presetId) });
    },
  });
}

export function useDeleteVariable() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ variableId }: { presetId: string; variableId: string }) =>
      storageApi.delete("prompt-variables", variableId),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: presetKeys.full(vars.presetId) });
    },
  });
}

export function useReorderVariables() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ presetId, variableIds }: { presetId: string; variableIds: string[] }) =>
      promptNestedApi.reorder<ChoiceBlock>({ presetId, kind: "variables", ids: variableIds }),
    onMutate: async ({ presetId, variableIds }) => {
      await qc.cancelQueries({ queryKey: presetKeys.full(presetId) });
      const previous = qc.getQueryData<PresetFullData>(presetKeys.full(presetId));
      if (previous) {
        const orderIndex = new Map(variableIds.map((id, index) => [id, index]));
        const sortedBlocks = [...previous.choiceBlocks].sort((left, right) => {
          const leftPos = orderIndex.get(left.id) ?? Number.POSITIVE_INFINITY;
          const rightPos = orderIndex.get(right.id) ?? Number.POSITIVE_INFINITY;
          return leftPos - rightPos;
        });
        qc.setQueryData<PresetFullData>(presetKeys.full(presetId), {
          ...previous,
          choiceBlocks: sortedBlocks,
        });
      }
      return { previous };
    },
    onError: (_error, vars, context) => {
      if (context?.previous) {
        qc.setQueryData(presetKeys.full(vars.presetId), context.previous);
      }
    },
    onSettled: (_data, _error, vars) => {
      qc.invalidateQueries({ queryKey: presetKeys.full(vars.presetId) });
    },
  });
}
