import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

const FIND_ACTIVE_ATTR = "data-marinara-find-active";
const FIND_DEBOUNCE_MS = 120;
const MAX_SEED_SELECTION_LENGTH = 120;
const EXCLUDED_ANCESTOR_SELECTOR = "[data-app-find-overlay], [inert], script, style, noscript, svg";

function isSearchableElement(element: HTMLElement): boolean {
  if (element.closest(EXCLUDED_ANCESTOR_SELECTOR)) return false;
  const style = window.getComputedStyle(element);
  return style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0";
}

function collectMatches(rawQuery: string): HTMLElement[] {
  const needle = rawQuery.trim().toLowerCase();
  if (!needle || !document.body) return [];

  const matched: HTMLElement[] = [];
  const seen = new Set<HTMLElement>();

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const text = node.textContent?.trim().toLowerCase();
      if (!text || !text.includes(needle)) return NodeFilter.FILTER_REJECT;
      const parent = node.parentElement;
      if (!parent || !isSearchableElement(parent)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  let current = walker.nextNode();
  while (current) {
    const host = current.parentElement;
    if (host && !seen.has(host)) {
      seen.add(host);
      matched.push(host);
    }
    current = walker.nextNode();
  }

  return matched;
}

export function AppFindOverlay() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<HTMLElement[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);
  const activeElementRef = useRef<HTMLElement | null>(null);

  const clearActiveHighlight = useCallback(() => {
    if (activeElementRef.current) {
      activeElementRef.current.removeAttribute(FIND_ACTIVE_ATTR);
      activeElementRef.current = null;
    }
  }, []);

  const closeOverlay = useCallback(() => {
    clearActiveHighlight();
    setOpen(false);
  }, [clearActiveHighlight]);

  const stepMatch = useCallback(
    (direction: 1 | -1) => {
      if (matches.length === 0) return;
      setActiveIndex((prev) => (prev + direction + matches.length) % matches.length);
    },
    [matches.length],
  );

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        const selection = window.getSelection()?.toString().trim() ?? "";
        if (selection && selection.length <= MAX_SEED_SELECTION_LENGTH && !selection.includes("\n")) {
          setQuery(selection);
        }
        setOpen(true);
        window.requestAnimationFrame(() => {
          inputRef.current?.focus();
          inputRef.current?.select();
        });
        return;
      }

      if (!open) return;

      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeOverlay();
        return;
      }

      if (event.key === "Enter" && event.target === inputRef.current) {
        event.preventDefault();
        stepMatch(event.shiftKey ? -1 : 1);
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [closeOverlay, open, stepMatch]);

  useEffect(() => {
    if (!open) {
      clearActiveHighlight();
      setMatches([]);
      setActiveIndex(0);
      return;
    }

    const timer = window.setTimeout(() => {
      const nextMatches = collectMatches(query);
      setMatches(nextMatches);
      setActiveIndex(0);
    }, FIND_DEBOUNCE_MS);

    return () => window.clearTimeout(timer);
  }, [clearActiveHighlight, open, query]);

  useEffect(() => {
    clearActiveHighlight();
    if (!open || matches.length === 0) return;

    const target = matches[activeIndex];
    if (target && target.isConnected) {
      target.setAttribute(FIND_ACTIVE_ATTR, "true");
      activeElementRef.current = target;
      if (typeof target.scrollIntoView === "function") {
        target.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
      }
    }

    return () => clearActiveHighlight();
  }, [activeIndex, clearActiveHighlight, matches, open]);

  if (!open) return null;

  const matchCounter = matches.length > 0 ? `${activeIndex + 1}/${matches.length}` : query.trim() ? "0/0" : "";

  return (
    <div
      data-app-find-overlay
      className="fixed right-4 top-[4.6rem] z-[80] flex min-w-[18rem] max-w-[calc(100vw-2rem)] items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--popover)]/95 p-1.5 text-xs text-[var(--foreground)] shadow-2xl backdrop-blur-xl"
    >
      <style>{`[${FIND_ACTIVE_ATTR}="true"] { outline: 2px solid var(--primary); outline-offset: 2px; border-radius: 0.25rem; background-color: color-mix(in srgb, var(--primary) 18%, transparent); }`}</style>
      <Search size="0.875rem" className="ml-1 shrink-0 text-[var(--muted-foreground)]" aria-hidden />
      <input
        ref={inputRef}
        type="text"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Find..."
        aria-label="Find..."
        className="min-w-0 flex-1 bg-transparent px-1 py-0.5 text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
      />
      <span className="shrink-0 px-1 text-[0.6875rem] tabular-nums text-[var(--muted-foreground)]">{matchCounter}</span>
      <button
        type="button"
        onClick={() => stepMatch(-1)}
        disabled={matches.length === 0}
        title="Previous match"
        aria-label="Previous match"
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] disabled:opacity-40"
      >
        <ChevronUp size="0.875rem" aria-hidden />
      </button>
      <button
        type="button"
        onClick={() => stepMatch(1)}
        disabled={matches.length === 0}
        title="Next match"
        aria-label="Next match"
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] disabled:opacity-40"
      >
        <ChevronDown size="0.875rem" aria-hidden />
      </button>
      <button
        type="button"
        onClick={closeOverlay}
        title="Close find"
        aria-label="Close find"
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
      >
        <X size="0.875rem" aria-hidden />
      </button>
    </div>
  );
}
