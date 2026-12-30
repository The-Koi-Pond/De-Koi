import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { ExternalLink, KeyRound, Loader2, Search, X } from "lucide-react";
import { gifsApi, type GifConfigResponse, type GifSearchResponse } from "../../api/integration-utility-api";
import { useEscapeOverlay } from "../../hooks/use-escape-overlay";

interface GifPickerProps {
  open: boolean;
  onClose: () => void;
  onSelect: (gifUrl: string) => void;
  anchorRef?: RefObject<HTMLElement | null>;
  containerRef?: RefObject<HTMLElement | null>;
}

type GifItem = GifSearchResponse["results"][number];

const VIEWPORT_PAD_PX = 8;
const PANEL_WIDTH_PX = 352;
const NARROW_VIEWPORT_PX = 480;
const SEARCH_DEBOUNCE_MS = 350;
const INFINITE_SCROLL_THRESHOLD_PX = 200;

function isGiphyApiKeyError(message: string): boolean {
  const lower = message.toLowerCase();
  return lower.includes("giphy api key") || lower.includes("giphy_api_key");
}

function readErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  if (typeof error === "string" && error.trim()) return error;
  return fallback;
}

function computePosition(anchor: HTMLElement | null, container: HTMLElement | null): CSSProperties {
  if (typeof window === "undefined") {
    return { bottom: VIEWPORT_PAD_PX, right: VIEWPORT_PAD_PX };
  }

  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const referenceElement = container ?? anchor;
  const bottom = referenceElement
    ? Math.max(VIEWPORT_PAD_PX, viewportHeight - referenceElement.getBoundingClientRect().top + VIEWPORT_PAD_PX)
    : VIEWPORT_PAD_PX;

  if (viewportWidth < NARROW_VIEWPORT_PX) {
    const panelWidth = Math.min(PANEL_WIDTH_PX, viewportWidth - VIEWPORT_PAD_PX * 2);
    const left = Math.max(VIEWPORT_PAD_PX, (viewportWidth - panelWidth) / 2);
    return { bottom, left, width: panelWidth };
  }

  if (anchor) {
    const anchorRect = anchor.getBoundingClientRect();
    const right = Math.max(VIEWPORT_PAD_PX, viewportWidth - anchorRect.right);
    return { bottom, right };
  }

  return { bottom, right: VIEWPORT_PAD_PX };
}

export function GifPicker({ open, onClose, onSelect, anchorRef, containerRef }: GifPickerProps) {
  useEscapeOverlay(
    useCallback(() => {
      onClose();
      return true;
    }, [onClose]),
    open,
  );

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <GifPickerPanel onClose={onClose} onSelect={onSelect} anchorRef={anchorRef} containerRef={containerRef} />,
    document.body,
  );
}

interface GifPickerPanelProps {
  onClose: () => void;
  onSelect: (gifUrl: string) => void;
  anchorRef?: RefObject<HTMLElement | null>;
  containerRef?: RefObject<HTMLElement | null>;
}

function GifPickerPanel({ onClose, onSelect, anchorRef, containerRef }: GifPickerPanelProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [position, setPosition] = useState<CSSProperties>(() =>
    computePosition(anchorRef?.current ?? null, containerRef?.current ?? null),
  );
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<GifItem[]>([]);
  const [nextPos, setNextPos] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsApiKey, setNeedsApiKey] = useState(false);

  const [gifConfig, setGifConfig] = useState<GifConfigResponse | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [savingKey, setSavingKey] = useState(false);

  const mountedRef = useRef(true);
  const requestSeqRef = useRef(0);
  const didInitialSearchRef = useRef(false);
  const lastSubmittedQueryRef = useRef("");
  const configHydratedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useLayoutEffect(() => {
    const updatePosition = () => {
      setPosition(computePosition(anchorRef?.current ?? null, containerRef?.current ?? null));
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    return () => {
      window.removeEventListener("resize", updatePosition);
    };
  }, [anchorRef, containerRef]);

  useEffect(() => {
    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (panelRef.current?.contains(target)) return;
      if (anchorRef?.current?.contains(target)) return;
      onClose();
    };
    document.addEventListener("mousedown", handleMouseDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
    };
  }, [anchorRef, onClose]);

  const hydrateConfigOnce = useCallback(() => {
    if (configHydratedRef.current) return;
    configHydratedRef.current = true;
    setLoadingConfig(true);
    setConfigError(null);

    void gifsApi
      .config()
      .then((config) => {
        if (!mountedRef.current) return;
        setGifConfig(config);
        setApiKeyInput(config.source === "stored" && config.apiKey ? config.apiKey : "");
      })
      .catch((err) => {
        if (!mountedRef.current) return;
        setConfigError(readErrorMessage(err, "Couldn't load GIPHY configuration."));
      })
      .finally(() => {
        if (mountedRef.current) {
          setLoadingConfig(false);
        }
      });
  }, []);

  const runSearch = useCallback(
    async (searchQuery: string, pos?: string) => {
      const seq = ++requestSeqRef.current;
      const isPagination = Boolean(pos);
      if (isPagination) {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setError(null);
      }

      try {
        const response = await gifsApi.search({
          q: searchQuery || undefined,
          limit: 20,
          pos,
        });
        if (!mountedRef.current || requestSeqRef.current !== seq) return;

        setNeedsApiKey(false);
        setError(null);
        setNextPos(response.next || "");
        setResults((prev) => {
          if (!isPagination) return response.results;
          const seen = new Set(prev.map((item) => item.id));
          const merged = [...prev];
          for (const item of response.results) {
            if (!seen.has(item.id)) {
              seen.add(item.id);
              merged.push(item);
            }
          }
          return merged;
        });
      } catch (err) {
        if (!mountedRef.current || requestSeqRef.current !== seq) return;
        const message = readErrorMessage(err, "Failed to load GIFs.");
        if (isGiphyApiKeyError(message)) {
          setNeedsApiKey(true);
          setError(null);
          setResults([]);
          setNextPos("");
          hydrateConfigOnce();
        } else {
          setError(message);
        }
      } finally {
        if (mountedRef.current && requestSeqRef.current === seq) {
          if (isPagination) {
            setLoadingMore(false);
          } else {
            setLoading(false);
          }
        }
      }
    },
    [hydrateConfigOnce],
  );

  // Initial trending search on mount.
  useEffect(() => {
    if (didInitialSearchRef.current) return;
    didInitialSearchRef.current = true;
    lastSubmittedQueryRef.current = "";
    void runSearch("");
    searchInputRef.current?.focus();
  }, [runSearch]);

  // Debounced search when query changes (skipped while missing-key setup is open).
  useEffect(() => {
    if (needsApiKey) return;
    if (query === lastSubmittedQueryRef.current) return;

    const timer = setTimeout(() => {
      lastSubmittedQueryRef.current = query;
      if (scrollRef.current) scrollRef.current.scrollTop = 0;
      void runSearch(query);
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
    };
  }, [needsApiKey, query, runSearch]);

  const handleScroll = () => {
    if (loading || loadingMore || !nextPos || needsApiKey) return;
    const el = scrollRef.current;
    if (!el) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < INFINITE_SCROLL_THRESHOLD_PX) {
      void runSearch(lastSubmittedQueryRef.current, nextPos);
    }
  };

  const handleSaveApiKey = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = apiKeyInput.trim();
    if (!trimmed || savingKey) return;
    setSavingKey(true);
    setConfigError(null);
    try {
      const updated = await gifsApi.updateConfig({ apiKey: trimmed });
      if (!mountedRef.current) return;
      setGifConfig(updated);
      setNeedsApiKey(false);
      setError(null);
      lastSubmittedQueryRef.current = query;
      void runSearch(query);
    } catch (err) {
      if (!mountedRef.current) return;
      setConfigError(readErrorMessage(err, "Couldn't save the GIPHY API key."));
    } finally {
      if (mountedRef.current) {
        setSavingKey(false);
      }
    }
  };

  const handleClearApiKey = async () => {
    if (savingKey) return;
    setSavingKey(true);
    setConfigError(null);
    try {
      const updated = await gifsApi.updateConfig({ apiKey: "" });
      if (!mountedRef.current) return;
      setGifConfig(updated);
      setApiKeyInput("");
      if (updated.hasApiKey) {
        setNeedsApiKey(false);
        lastSubmittedQueryRef.current = query;
        void runSearch(query);
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setConfigError(readErrorMessage(err, "Couldn't clear the saved GIPHY API key."));
    } finally {
      if (mountedRef.current) {
        setSavingKey(false);
      }
    }
  };

  return (
    <div
      ref={panelRef}
      style={position}
      role="dialog"
      aria-label="GIF Picker"
      className="fixed z-[9999] flex h-[24rem] max-h-[calc(100dvh-2rem)] w-[22rem] max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-2xl"
    >
      <div className="flex items-center gap-2 border-b border-[var(--border)] p-2.5">
        <div className="relative flex-1">
          <Search
            size="0.875rem"
            aria-hidden="true"
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)]"
          />
          <input
            ref={searchInputRef}
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search GIPHY..."
            aria-label="Search GIFs"
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] py-1.5 pl-8 pr-7 text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:border-[var(--primary)] focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            >
              <X size="0.75rem" />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close GIF picker"
          className="rounded-lg p-1.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"
        >
          <X size="0.875rem" />
        </button>
      </div>

      <div ref={scrollRef} onScroll={handleScroll} className="flex-1 overflow-y-auto p-2.5">
        {needsApiKey ? (
          <form onSubmit={(event) => void handleSaveApiKey(event)} className="space-y-3 p-1">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--foreground)]">
              <KeyRound size="0.9375rem" className="text-[var(--primary)]" />
              <span>GIPHY key required</span>
            </div>
            <p className="text-xs leading-relaxed text-[var(--muted-foreground)]">
              Add a free GIPHY API key to search and send GIFs.
            </p>
            {gifConfig?.envConfigured && (
              <p className="rounded-lg bg-[var(--secondary)]/60 px-2.5 py-1.5 text-[0.6875rem] text-[var(--muted-foreground)]">
                Environment key detected; a saved key overrides it.
              </p>
            )}
            <input
              type="password"
              value={apiKeyInput}
              disabled={savingKey || loadingConfig}
              onChange={(event) => setApiKeyInput(event.target.value)}
              placeholder="Paste GIPHY API key"
              aria-label="GIPHY API key"
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:border-[var(--primary)] focus:outline-none disabled:opacity-60"
            />
            {configError && (
              <p role="alert" className="text-xs text-[var(--destructive)]">
                {configError}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => void gifsApi.openApiKeyPage()}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--secondary)]/80"
              >
                <ExternalLink size="0.75rem" />
                Get key
              </button>
              <div className="flex items-center gap-1.5">
                {gifConfig?.source === "stored" && (
                  <button
                    type="button"
                    disabled={savingKey}
                    onClick={() => void handleClearApiKey()}
                    className="rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--secondary)]/80 disabled:opacity-50"
                  >
                    Clear
                  </button>
                )}
                <button
                  type="submit"
                  disabled={savingKey || !apiKeyInput.trim()}
                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  {savingKey && <Loader2 size="0.75rem" className="animate-spin" />}
                  Save
                </button>
              </div>
            </div>
          </form>
        ) : loading ? (
          <div className="flex h-full items-center justify-center">
            <Loader2 size="1.25rem" className="animate-spin text-[var(--muted-foreground)]" />
          </div>
        ) : error ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center">
            <p className="text-xs text-[var(--destructive)]">{error}</p>
            <button
              type="button"
              onClick={() => void runSearch(lastSubmittedQueryRef.current)}
              className="rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--secondary)]/80"
            >
              Retry
            </button>
          </div>
        ) : results.length === 0 ? (
          <div className="flex h-full items-center justify-center p-4 text-center text-xs text-[var(--muted-foreground)]">
            No GIFs found.
          </div>
        ) : (
          <>
            <div className="columns-2 gap-1.5">
              {results.map((gif) => (
                <button
                  key={gif.id}
                  type="button"
                  onClick={() => {
                    onSelect(gif.url);
                    onClose();
                  }}
                  title={gif.title || "Send GIF"}
                  className="mb-1.5 block w-full break-inside-avoid overflow-hidden rounded-lg border border-transparent bg-[var(--secondary)]/60 transition-all hover:border-[var(--primary)] focus-visible:border-[var(--primary)] focus-visible:outline-none"
                >
                  <img
                    src={gif.preview || gif.url}
                    alt={gif.title || "GIF"}
                    loading="lazy"
                    className="block w-full object-cover"
                  />
                </button>
              ))}
            </div>
            {loadingMore && (
              <div className="flex justify-center py-2">
                <Loader2 size="1rem" className="animate-spin text-[var(--muted-foreground)]" />
              </div>
            )}
          </>
        )}
      </div>

      <div className="flex items-center justify-end border-t border-[var(--border)] px-2.5 py-1.5 text-[0.625rem] font-medium text-[var(--muted-foreground)]">
        Powered by GIPHY
      </div>
    </div>
  );
}
