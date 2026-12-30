import { remoteHeaders, remoteRuntimeTarget } from "./remote-runtime";
import { invokeTauri } from "./tauri-client";

interface UrlBinaryResult {
  base64: string;
  mimeType?: string;
  contentType?: string;
}

function base64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function isRemoteRuntimeAssetUrl(url: string, baseUrl: string): boolean {
  try {
    const parsedUrl = new URL(url);
    const parsedBase = new URL(baseUrl);
    if (parsedUrl.origin !== parsedBase.origin) return false;
    const basePath = parsedBase.pathname.replace(/\/+$/, "");
    return parsedUrl.pathname.startsWith(`${basePath}/api/assets/`);
  } catch {
    return false;
  }
}

export const urlBinaryApi = {
  async load(url: string, fallbackMime = "application/octet-stream"): Promise<Blob> {
    if (url.startsWith("blob:")) {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`Failed to load ${url} (${response.status})`);
      }
      return response.blob();
    }

    const target = remoteRuntimeTarget();
    if (target && isRemoteRuntimeAssetUrl(url, target.baseUrl)) {
      const response = await fetch(url, {
        method: "GET",
        headers: remoteHeaders(target),
      });
      if (!response.ok) {
        throw new Error(`Failed to load ${url} (${response.status})`);
      }
      return response.blob();
    }

    const result = await invokeTauri<UrlBinaryResult>("load_url_binary", {
      url,
      fallbackMime,
    });
    const mimeType = result.mimeType || result.contentType || fallbackMime;
    return new Blob([base64ToUint8Array(result.base64)], { type: mimeType });
  },
};
