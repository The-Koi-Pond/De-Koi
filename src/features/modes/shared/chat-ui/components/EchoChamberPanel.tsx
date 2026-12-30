import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Radio, Trash2, X } from "lucide-react";

import { enabledChatAgentIds } from "../../../../../engine/contracts/types/agent";
import { agentApi } from "../../../../../shared/api/agent-api";
import { useIsMobile } from "../../../../../shared/hooks/use-is-mobile";
import { cn } from "../../../../../shared/lib/utils";
import { useAgentStore } from "../../../../../shared/stores/agent.store";
import { useChatStore } from "../../../../../shared/stores/chat.store";
import { useUIStore, type EchoChamberSide } from "../../../../../shared/stores/ui.store";
import { useChat } from "../../../../catalog/chats/index";
import { normalizeEchoMessages, readEchoRecord, readEchoText } from "../lib/echo-chamber-messages";

interface EchoChamberPanelProps {
  hiddenOnMobile?: boolean;
}

const MESSAGE_INTERVAL_MS = 30_000;

const NAME_COLORS = [
  "text-rose-400",
  "text-amber-400",
  "text-emerald-400",
  "text-cyan-400",
  "text-sky-400",
  "text-indigo-400",
  "text-violet-400",
  "text-fuchsia-400",
  "text-pink-400",
  "text-lime-400",
  "text-teal-400",
  "text-orange-400",
] as const;

const CORNERS: Array<{ side: EchoChamberSide; label: string }> = [
  { side: "top-left", label: "Top left" },
  { side: "top-right", label: "Top right" },
  { side: "bottom-left", label: "Bottom left" },
  { side: "bottom-right", label: "Bottom right" },
];

const DESKTOP_CORNER_CLASSES: Record<EchoChamberSide, string> = {
  "top-left": "left-4 top-16",
  "top-right": "right-4 top-16",
  "bottom-left": "bottom-24 left-4",
  "bottom-right": "bottom-24 right-4",
};

function nameColorClass(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return NAME_COLORS[Math.abs(hash) % NAME_COLORS.length]!;
}

function isEchoRun(run: unknown): boolean {
  const record = readEchoRecord(run);
  const agentType = readEchoText(record.agentType ?? record.agent_type);
  return agentType === "echo_message" || agentType === "echo-chamber";
}

function CornerPicker({ side, onSelect }: { side: EchoChamberSide; onSelect: (next: EchoChamberSide) => void }) {
  return (
    <div
      className="hidden grid-cols-2 gap-0.5 rounded-md border border-[var(--border)] bg-[var(--secondary)]/60 p-0.5 md:inline-flex md:grid"
      role="group"
      aria-label="Echo Chamber position"
    >
      {CORNERS.map((corner) => {
        const active = side === corner.side;
        return (
          <button
            key={corner.side}
            type="button"
            onClick={() => onSelect(corner.side)}
            aria-label={corner.label}
            aria-pressed={active}
            title={corner.label}
            className={cn(
              "h-2.5 w-2.5 rounded-[2px] transition-colors",
              active ? "bg-[var(--primary)]" : "bg-[var(--muted-foreground)]/30 hover:bg-[var(--muted-foreground)]/60",
            )}
          />
        );
      })}
    </div>
  );
}

export function EchoChamberPanel({ hiddenOnMobile = false }: EchoChamberPanelProps) {
  const activeChatId = useChatStore((s) => s.activeChatId);
  const { data: chat } = useChat(activeChatId);
  const isMobile = useIsMobile();

  const echoChamberOpen = useUIStore((s) => s.echoChamberOpen);
  const echoChamberSide = useUIStore((s) => s.echoChamberSide);
  const echoChamberDismissedChatIds = useUIStore((s) => s.echoChamberDismissedChatIds);
  const setEchoChamberOpen = useUIStore((s) => s.setEchoChamberOpen);
  const setEchoChamberSide = useUIStore((s) => s.setEchoChamberSide);

  const echoMessages = useAgentStore((s) => s.echoMessages);
  const echoVisibleCount = useAgentStore((s) => s.echoVisibleCount);
  const echoBaseline = useAgentStore((s) => s.echoBaseline);
  const echoLoadedChatId = useAgentStore((s) => s.echoLoadedChatId);
  const setEchoMessages = useAgentStore((s) => s.setEchoMessages);
  const setEchoVisibleCount = useAgentStore((s) => s.setEchoVisibleCount);
  const setEchoBaseline = useAgentStore((s) => s.setEchoBaseline);
  const setEchoLoadedChatId = useAgentStore((s) => s.setEchoLoadedChatId);
  const clearEchoMessages = useAgentStore((s) => s.clearEchoMessages);

  const scrollRef = useRef<HTMLDivElement>(null);
  const autoOpenedChatRef = useRef<string | null>(null);
  const [mobileTopPx, setMobileTopPx] = useState<number>(56);

  const echoEnabled = Boolean(
    activeChatId && chat && enabledChatAgentIds(chat.metadata, chat.mode).includes("echo-chamber"),
  );

  // Auto-open once per chat when enabled unless the user dismissed it for this chat.
  useEffect(() => {
    if (!activeChatId || !echoEnabled) return;
    if (autoOpenedChatRef.current === activeChatId) return;
    autoOpenedChatRef.current = activeChatId;
    if (!echoChamberOpen && !echoChamberDismissedChatIds[activeChatId]) {
      setEchoChamberOpen(true);
    }
  }, [activeChatId, echoChamberDismissedChatIds, echoChamberOpen, echoEnabled, setEchoChamberOpen]);

  // Load persisted echo_message runs once per activeChatId.
  useEffect(() => {
    if (!activeChatId || !echoEnabled) return;
    if (echoLoadedChatId === activeChatId) return;

    let cancelled = false;
    setEchoLoadedChatId(activeChatId);

    void agentApi
      .listRunsForChat<Record<string, unknown>>(activeChatId)
      .then((runs) => {
        if (cancelled) return;
        const echoRuns = (runs ?? []).filter(isEchoRun);
        const normalized = normalizeEchoMessages(echoRuns);
        setEchoMessages(normalized);
        setEchoBaseline(normalized.length);
        setEchoVisibleCount(normalized.length);
      })
      .catch(() => {
        // Leave existing state intact if fetching historical echo runs fails.
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeChatId,
    echoEnabled,
    echoLoadedChatId,
    setEchoBaseline,
    setEchoLoadedChatId,
    setEchoMessages,
    setEchoVisibleCount,
  ]);

  // Reveal messages up to baseline immediately; stagger newly arrived messages every 30s.
  useEffect(() => {
    if (!echoEnabled) return;
    const total = echoMessages.length;
    const minVisible = Math.min(echoBaseline, total);
    if (echoVisibleCount < minVisible) {
      setEchoVisibleCount(minVisible);
      return;
    }
    if (echoVisibleCount >= total) return;

    const timer = window.setTimeout(() => {
      setEchoVisibleCount(Math.min(total, echoVisibleCount + 1));
    }, MESSAGE_INTERVAL_MS);

    return () => window.clearTimeout(timer);
  }, [echoBaseline, echoEnabled, echoMessages.length, echoVisibleCount, setEchoVisibleCount]);

  // Position below visible `.rpg-hud` inside `.rpg-chat-area` on mobile.
  useLayoutEffect(() => {
    if (!isMobile || !echoEnabled || !echoChamberOpen || hiddenOnMobile) return;

    const measure = () => {
      const chatArea = document.querySelector<HTMLElement>(".rpg-chat-area");
      const hud = chatArea?.querySelector<HTMLElement>(".rpg-hud") ?? document.querySelector<HTMLElement>(".rpg-hud");
      if (!chatArea || !hud) {
        setMobileTopPx(56);
        return;
      }
      const areaRect = chatArea.getBoundingClientRect();
      const hudRect = hud.getBoundingClientRect();
      if (hudRect.height <= 0) {
        setMobileTopPx(16);
        return;
      }
      const hudBottom = Math.max(0, hudRect.bottom - areaRect.top);
      setMobileTopPx(Math.round(hudBottom + 8));
    };

    measure();
    window.addEventListener("resize", measure);
    const hudEl = document.querySelector<HTMLElement>(".rpg-hud");
    const observer = typeof ResizeObserver !== "undefined" && hudEl ? new ResizeObserver(measure) : null;
    if (observer && hudEl) observer.observe(hudEl);

    return () => {
      window.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, [echoChamberOpen, echoEnabled, hiddenOnMobile, isMobile]);

  const effectiveVisibleCount = Math.min(
    echoMessages.length,
    Math.max(echoVisibleCount, Math.min(echoBaseline, echoMessages.length)),
  );
  const visibleMessages = echoMessages.slice(0, effectiveVisibleCount);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [visibleMessages.length]);

  if (!activeChatId || !echoEnabled || !echoChamberOpen) return null;
  if (isMobile && hiddenOnMobile) return null;

  const handleClear = () => {
    clearEchoMessages();
    setEchoLoadedChatId(activeChatId);
    void agentApi.clearEchoMessages(activeChatId).catch(() => undefined);
  };

  const handleClose = () => {
    setEchoChamberOpen(false, activeChatId);
  };

  const mobileStyle = isMobile ? { top: mobileTopPx, left: 16, right: 16 } : undefined;

  return (
    <section
      aria-label="Echo Chamber"
      style={mobileStyle}
      className={cn(
        "absolute z-[60] flex max-h-72 flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)]/90 text-[var(--card-foreground)] shadow-2xl backdrop-blur-md",
        !isMobile && ["w-72", DESKTOP_CORNER_CLASSES[echoChamberSide]],
      )}
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border)]/60 px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Radio size="0.8125rem" className="shrink-0 text-[var(--primary)]" aria-hidden="true" />
          <span className="truncate text-xs font-semibold text-[var(--foreground)]">Echo Chamber</span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {!isMobile && <CornerPicker side={echoChamberSide} onSelect={setEchoChamberSide} />}
          <button
            type="button"
            onClick={handleClear}
            aria-label="Clear Echo Chamber"
            title="Clear messages"
            className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
          >
            <Trash2 size="0.75rem" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close Echo Chamber"
            title="Close"
            className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
          >
            <X size="0.8125rem" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div ref={scrollRef} className="flex-1 space-y-1.5 overflow-y-auto px-3 py-2 text-xs leading-relaxed">
        {visibleMessages.length === 0 ? (
          <p className="py-4 text-center text-[0.6875rem] text-[var(--muted-foreground)]">
            Waiting for audience reactions...
          </p>
        ) : (
          visibleMessages.map((msg, idx) => (
            <div key={`${msg.timestamp}-${idx}`} className="break-words">
              <span className={cn("mr-1.5 font-semibold", nameColorClass(msg.characterName))}>
                {msg.characterName}:
              </span>
              <span className="text-[var(--foreground)]/90">{msg.reaction}</span>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
