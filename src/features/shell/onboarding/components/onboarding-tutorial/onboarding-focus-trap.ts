import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

interface InertSnapshot {
  hadAttribute: boolean;
  previousInert: boolean;
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const candidates = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return candidates.filter((el) => {
    if (el.hidden || el.inert || el.closest("[inert]")) return false;
    if (el.getAttribute("aria-hidden") === "true") return false;
    const style = window.getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden";
  });
}

function focusFirstInDialog(dialog: HTMLElement) {
  const focusables = getFocusableElements(dialog);
  (focusables[0] ?? dialog).focus();
}

export function useOnboardingFocusAndInert(
  dialogRef: RefObject<HTMLDivElement | null>,
  onClose: () => void,
  onShellInertResync: () => void,
) {
  const onCloseRef = useRef(onClose);
  const onShellInertResyncRef = useRef(onShellInertResync);

  useEffect(() => {
    onCloseRef.current = onClose;
    onShellInertResyncRef.current = onShellInertResync;
  });

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const appShell = dialog.closest<HTMLElement>('[data-component="AppShell"]');
    const inertSnapshots = new Map<HTMLElement, InertSnapshot>();

    const markInert = (el: HTMLElement) => {
      if (el === dialog || el.contains(dialog) || dialog.contains(el)) return;
      if (!inertSnapshots.has(el)) {
        inertSnapshots.set(el, {
          hadAttribute: el.hasAttribute("inert"),
          previousInert: Boolean(el.inert),
        });
      }
      el.setAttribute("inert", "");
      el.inert = true;
    };

    const syncSiblingSubtreesInert = () => {
      if (!appShell) return;
      let current: HTMLElement | null = dialog;
      while (current && current !== appShell) {
        const parent: HTMLElement | null = current.parentElement;
        if (!parent) break;
        for (const child of Array.from(parent.children)) {
          if (child instanceof HTMLElement && child !== current) {
            markInert(child);
          }
        }
        current = parent;
      }
    };

    syncSiblingSubtreesInert();

    let observer: MutationObserver | null = null;
    if (appShell && typeof MutationObserver !== "undefined") {
      observer = new MutationObserver(() => {
        syncSiblingSubtreesInert();
      });
      observer.observe(appShell, { childList: true, subtree: true });
    }

    const focusRafId = window.requestAnimationFrame(() => {
      focusFirstInDialog(dialog);
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }

      if (event.key !== "Tab") return;

      const focusables = getFocusableElements(dialog);
      if (focusables.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;

      if (event.shiftKey) {
        if (active === first || !(active instanceof Node) || !dialog.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !(active instanceof Node) || !dialog.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };

    const handleFocusIn = (event: FocusEvent) => {
      if (event.target instanceof Node && !dialog.contains(event.target)) {
        focusFirstInDialog(dialog);
      }
    };

    document.addEventListener("keydown", handleKeyDown, true);
    document.addEventListener("focusin", handleFocusIn, true);

    return () => {
      window.cancelAnimationFrame(focusRafId);
      document.removeEventListener("keydown", handleKeyDown, true);
      document.removeEventListener("focusin", handleFocusIn, true);
      observer?.disconnect();

      for (const [el, snapshot] of inertSnapshots) {
        if (snapshot.hadAttribute) {
          el.setAttribute("inert", "");
        } else {
          el.removeAttribute("inert");
        }
        el.inert = snapshot.previousInert;
      }

      onShellInertResyncRef.current();

      if (previousFocus && previousFocus.isConnected) {
        previousFocus.focus();
      }
    };
  }, [dialogRef]);
}
