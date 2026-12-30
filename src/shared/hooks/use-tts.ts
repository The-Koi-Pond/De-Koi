import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { TTSConfig, TTSSource, TTSVoicesResponse } from "../../engine/contracts/types/tts";
import { ttsApi } from "../api/tts-api";
import { useMutation } from "./use-mutation";

export function useTTSConfig() {
  return useQuery<TTSConfig>({
    queryKey: ["tts", "config"],
    queryFn: () => ttsApi.config(),
    staleTime: 60_000,
  });
}

export function useCachedTTSConfig() {
  return useQuery<TTSConfig>({
    queryKey: ["tts", "config"],
    queryFn: () => ttsApi.config(),
    staleTime: 60_000,
    enabled: false,
  });
}

export function useUpdateTTSConfig() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (config: TTSConfig) => ttsApi.updateConfig(config),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["tts", "config"] });
      void queryClient.invalidateQueries({ queryKey: ["tts", "voices"] });
    },
  });
}

export function useTTSVoices(source: TTSSource, baseUrl: string, voicesPath: string, enabled = true) {
  return useQuery<TTSVoicesResponse>({
    queryKey: ["tts", "voices", source, baseUrl, voicesPath],
    queryFn: () => ttsApi.voices(),
    enabled: enabled && Boolean(baseUrl),
    staleTime: 5 * 60_000,
    retry: 1,
  });
}
