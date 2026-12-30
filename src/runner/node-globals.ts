// Side-effect bootstrap for the Node generation runner process.
import vm from "node:vm";
import { registerHostRegexRunner } from "../engine/generation-core/lorebooks/regex-timeout";
import { registerDeferredWorkerContextWrapper } from "../engine/generation/background-generation-coordinator";
import { bindDeferredRunnerCallerContext } from "./caller-context";

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(String(key)) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(String(key));
    },
    setItem(key: string, value: string) {
      store.set(String(key), String(value));
    },
  };
}

function hasUsableStorage(name: "localStorage" | "sessionStorage"): boolean {
  try {
    const candidate = (globalThis as Record<string, unknown>)[name] as Partial<Storage> | undefined;
    return Boolean(candidate && typeof candidate.getItem === "function" && typeof candidate.setItem === "function");
  } catch {
    return false;
  }
}

for (const name of ["localStorage", "sessionStorage"] as const) {
  if (!hasUsableStorage(name)) {
    Object.defineProperty(globalThis, name, {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
  }
}

registerHostRegexRunner((source, flags, text, timeoutMs) =>
  Boolean(vm.runInNewContext("new RegExp(source, flags).test(text)", { source, flags, text }, { timeout: timeoutMs })),
);

registerDeferredWorkerContextWrapper(bindDeferredRunnerCallerContext);
