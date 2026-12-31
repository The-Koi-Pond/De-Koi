import { useCallback, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { ArrowRight, BookOpen, Compass, Feather, MessageSquare, Orbit, Plug, Server, Upload } from "lucide-react";

import { hasEmbeddedTauriRuntime } from "../../../../shared/api/remote-runtime";
import { ModeIcon } from "../../../../shared/components/ModeIcon";
import { LotusDivider } from "../../../../shared/components/ui/LotusDivider";
import {
  filterLanguageGenerationConnections,
  isConnectionReadyToReply,
} from "../../../../shared/lib/connection-filters";
import { cn } from "../../../../shared/lib/utils";
import { useChatStore } from "../../../../shared/stores/chat.store";
import { useSetupJourneyStore } from "../../../../shared/stores/setup-journey.store";
import { useUIStore } from "../../../../shared/stores/ui.store";
import { useRecentChatSummaries } from "../../../catalog/chats/index";
import { useConnections } from "../../../catalog/connections/index";
import { useLibraryPresence } from "../../../catalog/library-presence";
import { NewChatConnectionGate } from "../../shared/chat-ui/new-chat-gate";
import { getDekiHomeLine, SETUP_STEP_ACTION_LABELS, type HomeMode } from "../lib/deki-home-lines";
import { getHomeSuggestions, type HomeSuggestionDestination } from "../lib/home-suggestions";
import { HomeKoiRing } from "./HomeKoiRing";
import { HomeModeChoices } from "./HomeModeChoices";
import { RecentChats } from "./RecentChats";

export const HOME_SPLASH_TEXTS = [
  "Where's my pizza?",
  "Sponsored by Donkey Kong",
  "How'd you find this repo?!",
  "Lamp oil? Rope? Bombs?",
  "Cloner? I hardly know-er.",
  '"We have AI roleplay at home!" (AI roleplay at home:)',
  "Vibe code go BRRRRRRRR",
  // "\n" starts a new line in the splash.
  "No rules just\n(CODE BREAKING SOUNDS)",
  "8008135",
  // A non-breaking space (U+00A0) keeps the frog on the same line as "passion".
  "Graphic design is my passion\u00A0🐸",
] as const;

export function pickHomeSplashText(random: () => number = Math.random): string {
  const value = random();
  const clamped = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
  const index = Math.min(HOME_SPLASH_TEXTS.length - 1, Math.floor(clamped * HOME_SPLASH_TEXTS.length));
  return HOME_SPLASH_TEXTS[index]!;
}

const quickStartModePreloads: Record<HomeMode, () => Promise<unknown>> = {
  conversation: () => import("../../conversation/index"),
  roleplay: () => import("../../roleplay/index"),
  fanfic: () => import("../../fanfic/index"),
  trance: () => import("../../trance/index"),
};

const prewarmedModes = new Set<HomeMode>();

function prewarmModeChunk(mode: HomeMode): void {
  if (prewarmedModes.has(mode)) return;
  prewarmedModes.add(mode);
  void quickStartModePreloads[mode]().catch(() => {
    prewarmedModes.delete(mode);
  });
}

interface QuickStartCardConfig {
  mode: HomeMode;
  label: string;
  description: string;
  borderColor: string;
  labelColor: string;
  iconBg: string;
  iconColor: string;
  renderIcon: () => ReactNode;
}

const QUICK_START_CARDS: readonly QuickStartCardConfig[] = [
  {
    mode: "conversation",
    label: "Conversation",
    description: "Text with characters or chat directly with your model.",
    borderColor: "#38bdf8",
    labelColor: "#7dd3fc",
    iconBg: "bg-sky-500/15",
    iconColor: "text-sky-400",
    renderIcon: () => <MessageSquare size="1.25rem" aria-hidden="true" />,
  },
  {
    mode: "roleplay",
    label: "Roleplay",
    description: "Play out scenes with characters, memory, and world state.",
    borderColor: "#34d399",
    labelColor: "#6ee7b7",
    iconBg: "bg-emerald-500/15",
    iconColor: "text-emerald-400",
    renderIcon: () => <BookOpen size="1.25rem" aria-hidden="true" />,
  },
  {
    mode: "fanfic",
    label: "Fanfic",
    description: "Pick fandom, ships, and tropes, then read chapter by chapter.",
    borderColor: "#fbbf24",
    labelColor: "#fcd34d",
    iconBg: "bg-amber-500/15",
    iconColor: "text-amber-400",
    renderIcon: () => <Feather size="1.25rem" aria-hidden="true" />,
  },
  {
    mode: "trance",
    label: "Scripts",
    description: "Direct-to-you character scripts read beat by beat.",
    borderColor: "#a78bfa",
    labelColor: "#c4b5fd",
    iconBg: "bg-violet-500/15",
    iconColor: "text-violet-400",
    renderIcon: () => <Orbit size="1.25rem" aria-hidden="true" />,
  },
];

function HomeSplashLetters({ text }: { text: string }) {
  // Letters are grouped per word so long lines wrap between words, never mid-word;
  // "\n" in the text forces a new line while the bounce wave counts across the whole splash.
  const lines = text.split("\n").map((line) => line.split(" "));
  let letterCursor = 0;

  return (
    <div className="koi-home-splash">
      <span className="sr-only">Launch splash: {text}</span>
      <span className="koi-home-splash-text" aria-hidden="true">
        {lines.map((words, lineIndex) => (
          <span key={lineIndex}>
            {lineIndex > 0 ? <br /> : null}
            {words.map((word, wordIndex) => {
              const letters = Array.from(word);
              return (
                <span key={`${lineIndex}-${wordIndex}-${word}`}>
                  {wordIndex > 0 ? " " : null}
                  <span className="koi-home-splash-word">
                    {letters.map((char, charIndex) => {
                      const index = letterCursor++;
                      return (
                        <span
                          key={`${lineIndex}-${wordIndex}-${charIndex}`}
                          className="koi-home-splash-letter"
                          style={{ "--splash-letter-index": index } as CSSProperties}
                        >
                          {char}
                        </span>
                      );
                    })}
                  </span>
                </span>
              );
            })}
          </span>
        ))}
      </span>
    </div>
  );
}

function SuggestionIcon({ destination }: { destination: HomeSuggestionDestination }) {
  switch (destination) {
    case "server-setup":
      return <Server size="1rem" className="shrink-0 text-[var(--primary)]" aria-hidden="true" />;
    case "connect-model":
      return <Plug size="1rem" className="shrink-0 text-[var(--primary)]" aria-hidden="true" />;
    case "library-import":
      return <Upload size="1rem" className="shrink-0 text-[var(--primary)]" aria-hidden="true" />;
    case "discover":
      return <Compass size="1rem" className="shrink-0 text-[var(--primary)]" aria-hidden="true" />;
  }
}

function QuickStartCard({
  card,
  onStart,
  onPrewarm,
}: {
  card: QuickStartCardConfig;
  onStart: (mode: HomeMode) => void;
  onPrewarm: (mode: HomeMode) => void;
}) {
  return (
    <button
      type="button"
      aria-label={`Start ${card.label} chat`}
      onClick={() => {
        onPrewarm(card.mode);
        onStart(card.mode);
      }}
      onPointerEnter={() => onPrewarm(card.mode)}
      onFocus={() => onPrewarm(card.mode)}
      className="koi-start-card group flex flex-col items-start gap-2.5 rounded-2xl border p-4 text-left hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
      style={
        {
          "--quick-start-border": card.borderColor,
          "--quick-start-label": card.labelColor,
        } as CSSProperties
      }
    >
      <span
        className={cn(
          "koi-start-icon flex h-10 w-10 items-center justify-center rounded-xl",
          card.iconBg,
          card.iconColor,
        )}
      >
        <ModeIcon mode={card.mode} size="1.25rem" fallback={card.renderIcon()} />
      </span>
      <div className="space-y-1">
        <div className="koi-start-label text-sm font-semibold">{card.label}</div>
        <p className="text-xs leading-relaxed text-[var(--muted-foreground)]">{card.description}</p>
      </div>
    </button>
  );
}

interface ModeHomeSurfaceProps {
  onOpenDiscover?: () => void;
  hasActivity?: boolean;
  readinessSurface?: ReactNode;
}

export function ModeHomeSurface({
  onOpenDiscover,
  hasActivity = false,
  readinessSurface = null,
}: ModeHomeSurfaceProps) {
  const [splashText] = useState(() => pickHomeSplashText());
  const [hoveredMode, setHoveredMode] = useState<HomeMode | null>(null);
  const [dekiHopping, setDekiHopping] = useState(false);

  const visualTheme = useUIStore((state) => state.visualTheme);
  const theme = useUIStore((state) => state.theme);
  const remoteRuntimeUrl = useUIStore((state) => state.remoteRuntimeUrl);
  const openRightPanel = useUIStore((state) => state.openRightPanel);

  const pendingNewChatMode = useChatStore((state) => state.pendingNewChatMode);
  const setPendingNewChatMode = useChatStore((state) => state.setPendingNewChatMode);

  const { data: connections } = useConnections();
  const { data: recentChats } = useRecentChatSummaries(3);
  const libraryPresence = useLibraryPresence();

  const isPond = visualTheme === "pond";
  const isReturningUser = hasActivity || (recentChats?.length ?? 0) > 0;
  const embedded = hasEmbeddedTauriRuntime();
  const needsServerSetup = !embedded && !(remoteRuntimeUrl?.trim() ?? "");

  const hasLanguageModel = useMemo(
    () =>
      filterLanguageGenerationConnections(connections).some((connection) => {
        const provider = connection.provider?.trim().toLowerCase();
        return (
          Boolean(connection.id?.trim()) &&
          provider !== "tts" &&
          provider !== "text_to_speech" &&
          isConnectionReadyToReply(connection)
        );
      }),
    [connections],
  );

  const libraryIsEmpty = libraryPresence.status === "empty" && libraryPresence.isEmpty === true;

  const suggestions = useMemo(
    () =>
      getHomeSuggestions({
        needsServerSetup,
        hasLanguageModel,
        libraryIsEmpty,
        hasActivity: isReturningUser,
      }),
    [hasLanguageModel, isReturningUser, libraryIsEmpty, needsServerSetup],
  );

  const handleStartMode = useCallback((mode: HomeMode) => {
    useSetupJourneyStore.getState().begin(mode);
  }, []);

  const handleSuggestionAction = useCallback(
    (destination: HomeSuggestionDestination) => {
      const ui = useUIStore.getState();
      switch (destination) {
        case "server-setup":
          ui.setSettingsTab?.("advanced");
          openRightPanel("settings");
          return;
        case "connect-model":
          openRightPanel("connections");
          return;
        case "library-import":
          ui.setSettingsTab?.("import");
          openRightPanel("settings");
          return;
        case "discover":
          onOpenDiscover?.();
          return;
      }
    },
    [onOpenDiscover, openRightPanel],
  );

  const handleModeHint = useCallback((mode: HomeMode, active: boolean) => {
    setHoveredMode((current) => {
      if (active) {
        if (current !== mode) setDekiHopping(true);
        return mode;
      }
      return current === mode ? null : current;
    });
  }, []);

  const logoSrc = theme === "light" ? "/de-koi-logo.svg" : "/de-koi-logo-dark.svg";
  const nextSetupStep = suggestions.find(
    (suggestion): suggestion is typeof suggestion & { destination: Exclude<HomeSuggestionDestination, "discover"> } =>
      suggestion.destination !== "discover",
  );
  const dekiLine = getDekiHomeLine({
    activeMode: hoveredMode,
    nextStep: suggestions[0]?.destination,
  });

  const homeTitle = (
    <h3 className="koi-glow-text de-koi-display-title flex items-center justify-center gap-2 text-2xl font-bold tracking-tight sm:text-3xl">
      <img src="/koi-mark.svg" alt="" aria-hidden="true" className="h-5 w-5 opacity-85" />
      <span>De-Koi</span>
      <img src="/koi-mark.svg" alt="" aria-hidden="true" className="h-5 w-5 -scale-x-100 opacity-85" />
    </h3>
  );

  return (
    <div
      data-component="ChatArea.EmptyState"
      className="@container flex h-full flex-1 flex-col items-center overflow-y-auto px-4 py-8 sm:px-6"
    >
      {isPond ? (
        <div className="my-auto flex w-full max-w-2xl flex-col items-center gap-5">
          {homeTitle}
          <HomeKoiRing>
            <span
              className={cn("koi-ring-deki", dekiHopping && "koi-ring-deki-hop")}
              onAnimationEnd={() => setDekiHopping(false)}
            >
              <img src="/deki-steady.svg" alt="Deki-senpai" className="koi-ring-deki-live" />
              <img src="/deki.svg" alt="" aria-hidden="true" className="koi-ring-deki-still" />
            </span>
            <HomeSplashLetters text={splashText} />
          </HomeKoiRing>

          <div className="deki-home-dialogue">
            <span className="deki-home-nameplate">Deki-senpai</span>
            <p className="deki-home-bubble">
              {dekiLine}
              <span className="deki-home-next" aria-hidden="true">
                ▼
              </span>
            </p>
            {(nextSetupStep || onOpenDiscover) && (
              <div className="deki-home-actions">
                {nextSetupStep && (
                  <button
                    type="button"
                    className="deki-home-action deki-home-action-primary"
                    onClick={() => handleSuggestionAction(nextSetupStep.destination)}
                  >
                    {SETUP_STEP_ACTION_LABELS[nextSetupStep.destination]}
                  </button>
                )}
                {onOpenDiscover && (
                  <button type="button" className="deki-home-action" onClick={onOpenDiscover}>
                    Discover
                  </button>
                )}
              </div>
            )}
          </div>

          <div data-home-section="readiness" className={readinessSurface ? "w-full max-w-2xl" : "contents"}>
            {readinessSurface}
          </div>

          <div data-home-section="mode-cards" className="flex w-full justify-center">
            <HomeModeChoices onPick={handleStartMode} onPrewarm={prewarmModeChunk} onHint={handleModeHint} />
          </div>

          <LotusDivider className="my-1" />

          <div data-home-section="recent-chats" className="w-full max-w-2xl">
            <RecentChats />
          </div>
        </div>
      ) : (
        <div className="my-auto flex w-full max-w-3xl flex-col items-center gap-6">
          <div className="koi-home-hero relative flex flex-col items-center pt-2 text-center">
            <img src={logoSrc} alt="De-Koi" className="koi-home-logo h-20 w-auto sm:h-24" />
            <HomeSplashLetters text={splashText} />
            <div className="mt-3">{homeTitle}</div>
            <p className="mt-2 max-w-md text-sm text-[var(--muted-foreground)]">
              {isReturningUser
                ? "Pick up a recent chat, or start something new."
                : "To get started, choose the type of chat you'd like to open."}
            </p>
          </div>

          <div data-home-section="readiness" className={readinessSurface ? "w-full max-w-3xl" : "contents"}>
            {readinessSurface}
          </div>

          <div data-home-section="recent-chats" className="w-full max-w-3xl">
            <RecentChats />
          </div>

          <div data-home-section="mode-cards" className="grid w-full max-w-3xl grid-cols-2 gap-3 @xl:grid-cols-4">
            {QUICK_START_CARDS.map((card) => (
              <QuickStartCard key={card.mode} card={card} onStart={handleStartMode} onPrewarm={prewarmModeChunk} />
            ))}
          </div>

          {suggestions.length > 0 && (
            <section data-home-section="suggestions" aria-label="Next steps" className="w-full max-w-3xl space-y-2.5">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                Next steps
              </h2>
              <div className="flex flex-wrap gap-2">
                {suggestions.map((suggestion) => (
                  <button
                    key={suggestion.destination}
                    type="button"
                    data-home-suggestion={suggestion.destination}
                    onClick={() => handleSuggestionAction(suggestion.destination)}
                    className="group flex w-full items-start gap-3 rounded-xl border border-[var(--border)] bg-[var(--card)]/90 p-3 text-left transition-colors hover:border-[var(--primary)]/50 hover:bg-[var(--accent)]/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] @md:w-[calc(50%-0.25rem)] @xl:w-[calc(33.333%-0.34rem)]"
                  >
                    <span className="mt-0.5">
                      <SuggestionIcon destination={suggestion.destination} />
                    </span>
                    <span className="min-w-0 flex-1 space-y-0.5">
                      <span className="flex items-center justify-between gap-2 text-xs font-semibold text-[var(--foreground)] group-hover:text-[var(--primary)]">
                        <span>{suggestion.label}</span>
                        <ArrowRight
                          size="0.875rem"
                          className="shrink-0 text-[var(--muted-foreground)] transition-transform group-hover:translate-x-0.5"
                          aria-hidden="true"
                        />
                      </span>
                      <span className="block text-xs leading-snug text-[var(--muted-foreground)]">
                        {suggestion.description}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {pendingNewChatMode && (
        <NewChatConnectionGate mode={pendingNewChatMode} onClose={() => setPendingNewChatMode(null)} />
      )}
    </div>
  );
}
