const RANGE_VALUE_SETTER_PATCHED = Symbol("de-koi.range-slider-sync.value-setter");
const RANGE_SYNC_EVENTS = ["input", "change", "focusin", "pointerover"] as const;

type PatchedInputValueSetter = ((this: HTMLInputElement, value: string) => void) & {
  [RANGE_VALUE_SETTER_PATCHED]?: boolean;
};

const nativeInputValueDescriptor =
  typeof HTMLInputElement !== "undefined" ? Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value") : null;

function syncRangeProgress(input: HTMLInputElement): void {
  const min = Number(input.min || 0);
  const max = Number(input.max || 100);
  const value = Number(input.value || 0);
  const span = max - min;
  const rawPercent = Number.isFinite(span) && span > 0 ? ((value - min) / span) * 100 : 0;
  const clampedPercent = Number.isFinite(rawPercent) ? Math.max(0, Math.min(100, rawPercent)) : 0;
  input.style.setProperty("--range-progress", `${clampedPercent}%`);
}

function syncRangeInputsWithin(node: Node): void {
  if (node instanceof HTMLInputElement) {
    if (node.type === "range") {
      syncRangeProgress(node);
    }
    return;
  }
  if (node instanceof Element) {
    node.querySelectorAll<HTMLInputElement>('input[type="range"]').forEach(syncRangeProgress);
  }
}

function patchRangeValueSetter(): () => void {
  if (
    typeof HTMLInputElement === "undefined" ||
    !nativeInputValueDescriptor?.set ||
    !nativeInputValueDescriptor.configurable
  ) {
    return () => {};
  }

  const currentDescriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  if ((currentDescriptor?.set as PatchedInputValueSetter | undefined)?.[RANGE_VALUE_SETTER_PATCHED]) {
    return () => {};
  }

  const nativeSetter = nativeInputValueDescriptor.set;
  const wrappedSetter: PatchedInputValueSetter = function (this: HTMLInputElement, nextValue: string) {
    nativeSetter.call(this, nextValue);
    if (this.type === "range") {
      syncRangeProgress(this);
    }
  };
  wrappedSetter[RANGE_VALUE_SETTER_PATCHED] = true;

  Object.defineProperty(HTMLInputElement.prototype, "value", {
    ...nativeInputValueDescriptor,
    set: wrappedSetter,
  });

  return () => {
    const latestDescriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
    if (latestDescriptor?.set === wrappedSetter) {
      Object.defineProperty(HTMLInputElement.prototype, "value", nativeInputValueDescriptor);
    }
  };
}

export function installRangeSliderSync(): () => void {
  if (typeof document === "undefined") {
    return () => {};
  }

  document.querySelectorAll<HTMLInputElement>('input[type="range"]').forEach(syncRangeProgress);

  const handleRangeEvent = (event: Event) => {
    const target = event.target;
    if (target instanceof HTMLInputElement && target.type === "range") {
      syncRangeProgress(target);
    }
  };

  for (const eventName of RANGE_SYNC_EVENTS) {
    document.addEventListener(eventName, handleRangeEvent, true);
  }

  let observer: MutationObserver | null = null;
  if (document.body && typeof MutationObserver !== "undefined") {
    observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const addedNode of mutation.addedNodes) {
          syncRangeInputsWithin(addedNode);
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  const disposeValueSetter = patchRangeValueSetter();

  return () => {
    observer?.disconnect();
    for (const eventName of RANGE_SYNC_EVENTS) {
      document.removeEventListener(eventName, handleRangeEvent, true);
    }
    disposeValueSetter();
  };
}
