import type { StorageGateway } from "../../engine/capabilities/storage";
import type { InstalledExtension } from "../../engine/contracts/types/extension";
import { storageApi } from "../../shared/api/storage-api";
import { createExtensionStorageApi } from "./extension-storage-api";

export type ExtensionRuntimeDeps = {
  console?: Pick<Console, "error" | "warn">;
  createObjectUrl?: (blob: Blob) => string;
  importModule?: (url: string) => Promise<unknown>;
  now?: () => number;
  random?: () => number;
  revokeObjectUrl?: (url: string) => void;
  storage?: Pick<StorageGateway, "list" | "get" | "create" | "update" | "delete">;
};

export type RunningExtensionScript = {
  cleanup: () => void;
  execution: Promise<void>;
};

type RunnableExtension = Pick<
  InstalledExtension,
  "id" | "name" | "js" | "storageNamespaceId" | "source" | "manifestVersion" | "permissions"
> & {
  js: string;
};

type ExtensionRuntimeGlobal = typeof globalThis & {
  __marinaraExtensionApis?: Map<string, unknown>;
};

interface ExtensionRuntimeApi {
  extensionId: string;
  extensionName: string;
  addStyle?: (css: string) => HTMLStyleElement;
  addElement?: (parent: Element | string, tag: string, attrs?: Record<string, string>) => HTMLElement | null;
  storage?: ReturnType<typeof createExtensionStorageApi>;
  on?: (target: EventTarget, event: string, handler: EventListenerOrEventListenerObject) => void;
  setInterval?: (fn: () => void, ms: number) => number;
  setTimeout?: (fn: () => void, ms: number) => number;
  observe?: (
    target: Element | string,
    callback: MutationCallback,
    options?: MutationObserverInit,
  ) => MutationObserver | null;
  onCleanup?: (fn: () => void) => void;
}

function getExtensionApiRegistry(): Map<string, unknown> {
  const runtimeGlobal = globalThis as ExtensionRuntimeGlobal;
  if (!runtimeGlobal.__marinaraExtensionApis) {
    runtimeGlobal.__marinaraExtensionApis = new Map<string, unknown>();
  }
  return runtimeGlobal.__marinaraExtensionApis;
}

function sanitizeSourceUrlName(name: string): string {
  const sanitized = name
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return sanitized || "extension";
}

function resolveTargetElement(target: Element | string): Element | null {
  return typeof target === "string" ? document.querySelector(target) : target;
}

export function executeCustomExtensionJavaScript(
  ext: RunnableExtension,
  deps: ExtensionRuntimeDeps = {},
): RunningExtensionScript {
  const logger = deps.console ?? console;
  const now = deps.now ?? Date.now;
  const random = deps.random ?? Math.random;
  const createObjectUrl = deps.createObjectUrl ?? URL.createObjectURL.bind(URL);
  const revokeObjectUrl = deps.revokeObjectUrl ?? URL.revokeObjectURL.bind(URL);
  const importModule = deps.importModule ?? ((url: string) => import(/* @vite-ignore */ url));
  const extensionStorage = deps.storage ?? storageApi;

  const registry = getExtensionApiRegistry();
  const apiKey = `${ext.id}-${now()}-${random().toString(36).slice(2)}`;
  const cleanups: Array<() => void> = [];
  let disposed = false;
  let revoked = false;

  const runSingleCleanup = (fn: () => void) => {
    try {
      fn();
    } catch (error) {
      logger.warn(`[Extension:${ext.name}] Cleanup failed:`, error);
    }
  };

  const registerCleanup = (fn: () => void) => {
    if (disposed) {
      runSingleCleanup(fn);
      return;
    }
    cleanups.push(fn);
  };

  const runAllCleanups = () => {
    const pending = cleanups.splice(0, cleanups.length);
    for (const fn of pending) {
      runSingleCleanup(fn);
    }
  };

  const extensionAPI: ExtensionRuntimeApi = {
    extensionId: ext.id,
    extensionName: ext.name,
    addStyle(css: string) {
      const styleEl = document.createElement("style");
      styleEl.id = `marinara-ext-js-style-${ext.id}-${now()}`;
      styleEl.textContent = css;
      document.head.appendChild(styleEl);
      registerCleanup(() => styleEl.remove());
      return styleEl;
    },
    addElement(parent: Element | string, tag: string, attrs?: Record<string, string>) {
      const target = resolveTargetElement(parent);
      if (!target) return null;
      const element = document.createElement(tag);
      if (attrs) {
        for (const [key, value] of Object.entries(attrs)) {
          if (key === "innerHTML") {
            element.innerHTML = value;
          } else if (key === "textContent") {
            element.textContent = value;
          } else {
            element.setAttribute(key, value);
          }
        }
      }
      target.appendChild(element);
      registerCleanup(() => element.remove());
      return element;
    },
    storage: createExtensionStorageApi(extensionStorage, ext.storageNamespaceId ?? ext.id),
    on(target: EventTarget, event: string, handler: EventListenerOrEventListenerObject) {
      target.addEventListener(event, handler);
      registerCleanup(() => target.removeEventListener(event, handler));
    },
    setInterval(fn: () => void, ms: number) {
      const timerId = window.setInterval(fn, ms);
      registerCleanup(() => window.clearInterval(timerId));
      return timerId;
    },
    setTimeout(fn: () => void, ms: number) {
      const timerId = window.setTimeout(fn, ms);
      registerCleanup(() => window.clearTimeout(timerId));
      return timerId;
    },
    observe(target: Element | string, callback: MutationCallback, options?: MutationObserverInit) {
      const resolved = resolveTargetElement(target);
      if (!resolved) return null;
      const observer = new MutationObserver(callback);
      observer.observe(resolved, options || { childList: true, subtree: true });
      registerCleanup(() => observer.disconnect());
      return observer;
    },
    onCleanup(fn: () => void) {
      registerCleanup(fn);
    },
  };

  if (ext.source === "package" || ext.manifestVersion != null) {
    const permissions = new Set(ext.permissions ?? []);
    if (!permissions.has("ui:styles")) {
      delete extensionAPI.addStyle;
    }
    if (!permissions.has("storage:plugin-memory")) {
      delete extensionAPI.storage;
    }
    if (!permissions.has("runtime:dom")) {
      delete extensionAPI.addElement;
      delete extensionAPI.on;
      delete extensionAPI.setInterval;
      delete extensionAPI.setTimeout;
      delete extensionAPI.observe;
      delete extensionAPI.onCleanup;
    }
  }

  const sourceName = sanitizeSourceUrlName(ext.name);
  const moduleSource = [
    `const marinara = globalThis.__marinaraExtensionApis?.get(${JSON.stringify(apiKey)});`,
    `if (!marinara) throw new Error("Extension runtime API was unavailable.");`,
    `const executeExtension = function(marinara) {`,
    ext.js,
    `};`,
    `executeExtension.call(globalThis, marinara);`,
    `export {};`,
    `//# sourceURL=marinara-extension-${sourceName}.js`,
  ].join("\n");

  const blob = new Blob([moduleSource], { type: "text/javascript" });
  const objectUrl = createObjectUrl(blob);

  const revokeUrlOnce = () => {
    if (revoked) return;
    revoked = true;
    revokeObjectUrl(objectUrl);
  };

  registry.set(apiKey, extensionAPI);

  const execution = (async () => {
    try {
      await importModule(objectUrl);
    } catch (error) {
      if (!disposed) {
        logger.error(`[Extension:${ext.name}] Failed to execute:`, error);
        runAllCleanups();
      }
    } finally {
      revokeUrlOnce();
      registry.delete(apiKey);
    }
  })();

  const cleanup = () => {
    disposed = true;
    revokeUrlOnce();
    registry.delete(apiKey);
    runAllCleanups();
  };

  return { cleanup, execution };
}
