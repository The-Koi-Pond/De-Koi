interface SendKeyEventLike {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  isComposing?: boolean;
  keyCode?: number;
  nativeEvent?: {
    isComposing?: boolean;
    keyCode?: number;
  };
}

interface SendShortcutEnvironment {
  finePointer?: boolean;
  apple?: boolean;
}

function isComposingEvent(event: SendKeyEventLike): boolean {
  return Boolean(
    event.isComposing || event.nativeEvent?.isComposing || event.keyCode === 229 || event.nativeEvent?.keyCode === 229,
  );
}

function detectFinePointer(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return true;
  }
  if (window.matchMedia("(pointer: fine)").matches || window.matchMedia("(any-pointer: fine)").matches) {
    return true;
  }
  return !window.matchMedia("(pointer: coarse)").matches;
}

function detectApplePlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  const userAgentData = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData;
  const platform = userAgentData?.platform || navigator.platform || navigator.userAgent || "";
  return /mac|iphone|ipad|ipod/i.test(platform);
}

export function isSendShortcut(event: SendKeyEventLike, enterToSend: boolean): boolean {
  if (isComposingEvent(event)) return false;
  if (event.key !== "Enter") return false;
  if (event.shiftKey) return false;
  return enterToSend || event.ctrlKey || event.metaKey;
}

export function sendShortcutHint(enterToSend: boolean, env?: SendShortcutEnvironment): string | null {
  if (enterToSend) return null;
  const finePointer = env?.finePointer ?? detectFinePointer();
  if (!finePointer) return null;
  const apple = env?.apple ?? detectApplePlatform();
  return apple ? "⌘+Enter" : "Ctrl+Enter";
}
