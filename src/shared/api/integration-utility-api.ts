import { openExternalUrl } from "./external-link-api";
import {
  fileToUploadPayload,
  KNOWLEDGE_SOURCE_UPLOAD_SIZE_ERROR,
  MAX_KNOWLEDGE_SOURCE_UPLOAD_BYTES,
} from "./file-payload";
import { invokeTauri } from "./tauri-client";

const GIPHY_DASHBOARD_URL = "https://developers.giphy.com/dashboard/";

export interface GifSearchResponse {
  results: Array<{
    id: string;
    title: string;
    url: string;
    preview: string;
    width?: number;
    height?: number;
  }>;
  next: string;
}

export interface GifConfigResponse {
  hasApiKey: boolean;
  apiKey: string | null;
  source: "stored" | "env" | "missing" | string;
  envConfigured: boolean;
}

export const gifsApi = {
  config: () => invokeTauri<GifConfigResponse>("gif_config"),

  updateConfig: (body: { apiKey: string }) => invokeTauri<GifConfigResponse>("gif_update_config", { body }),

  search: (params: { q?: string; limit?: number; pos?: string } = {}) =>
    invokeTauri<GifSearchResponse>("gif_search", {
      ...(params.q !== undefined ? { q: params.q } : {}),
      ...(params.limit !== undefined ? { limit: params.limit } : {}),
      ...(params.pos !== undefined ? { pos: params.pos } : {}),
    }),

  openApiKeyPage: () => openExternalUrl(GIPHY_DASHBOARD_URL),
};

export const knowledgeSourcesApi = {
  list: <T = unknown>() => invokeTauri<T>("knowledge_sources_list"),

  upload: async <T = unknown>(file: File) => {
    const payload = await fileToUploadPayload(file, {
      maxBytes: MAX_KNOWLEDGE_SOURCE_UPLOAD_BYTES,
      tooLargeMessage: KNOWLEDGE_SOURCE_UPLOAD_SIZE_ERROR,
    });
    return invokeTauri<T>("knowledge_source_upload", { body: { file: payload } });
  },

  delete: <T = unknown>(id: string) => invokeTauri<T>("knowledge_source_delete", { id }),

  text: <T = unknown>(id: string) => invokeTauri<T>("knowledge_source_text", { id }),
};

export const connectionsUtilityApi = {
  list: <T = unknown>() => invokeTauri<T>("storage_list", { entity: "connections" }),
};
