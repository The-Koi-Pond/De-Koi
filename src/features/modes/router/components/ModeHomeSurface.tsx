import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { BookOpen, Compass, Feather, Import, MessageSquare, Orbit, Plug, Server } from "lucide-react";
import { useConnections } from "../../../catalog/connections/index";
import { useRecentChatSummaries } from "../../../catalog/chats/index";
import { NewChatConnectionGate } from "../../shared/chat-ui/new-chat-gate";
import {
  filterLanguageGenerationConnections,
  isConnectionReadyToReply,
} from "../../../../shared/lib/connection-filters";
import { cn } from "../../../../shared/lib/utils";
import { useChatStore } from "../../../../shared/stores/chat.store";
import { useSetupJourneyStore } from "../../../../shared/stores/setup-journey.store";
import { useUIStore } from "../../../../shared/stores/ui.store";
import { hasEmbeddedTauriRuntime } from "../../../../shared/api/remote-runtime";
import { HomeKoiRing } from "./HomeKoiRing";
import { HomeModeChoices } from "./HomeModeChoices";
import { LotusDivider } from "../../../../shared/components/ui/LotusDivider";
import { getDekiHomeLine, SETUP_STEP_ACTION_LABELS, type HomeMode } from "../lib/deki-home-lines";
import { RecentChats } from "./RecentChats";
import { getHomeSuggestions, type HomeSuggestionDestination } from "../lib/home-suggestions";
import { useLibraryPresence } from "../../../catalog/library-presence";

type QuickStartMode = HomeMode;

const quickStartModePreloads: Record<QuickStartMode, () => Promise<unknown>> = {
  conversation: () => import("../../conversation/index"),
  roleplay: () => import("../../roleplay/index"),
  fanfic: () => import("../../fanfic/index"),
  trance: () => import("../../trance/index"),
};
const preloadedQuickStartModes = new Set<QuickStartMode>();

/** How long Deki's hop lasts when they start explaining a mode (Pond theme). */
const DEKI_HOP_MS = 700;

function prewarmQuickStartMode(mode: QuickStartMode): void {
  if (preloadedQuickStartModes.has(mode)) return;
  preloadedQuickStartModes.add(mode);
  quickStartModePreloads[mode]().catch(() => preloadedQuickStartModes.delete(mode));
}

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

export function pickHomeSplashText(random = Math.random): string {
  const index = Math.min(HOME_SPLASH_TEXTS.length - 1, Math.max(0, Math.floor(random() * HOME_SPLASH_TEXTS.length)));
  return HOME_SPLASH_TEXTS[index] ?? HOME_SPLASH_TEXTS[0];
}

function HomeSplashLetters({ text }: { text: string }) {
  // Letters are grouped per word (each word stays on one line), so a long
  // line wraps between words, never mid-word; "\n" in the text forces a new
  // line. The bounce wave counts letters across the whole splash.
  let letterIndex = 0;
  const lines = text
    .split("\n")
    .map((line) => line.split(" ").map((word) => Array.from(word).map((letter) => ({ letter, index: letterIndex++ }))));
  return (
    <span aria-hidden="true" className="koi-home-splash-text">
      {lines.map((words, lineIndex) => (
        <span key={lineIndex}>
          {lineIndex > 0 && <br />}
          {words.map((letters, wordIndex) => (
            <span key={wordIndex}>
              {wordIndex > 0 && " "}
              <span className="koi-home-splash-word">
                {letters.map(({ letter, index }) => (
                  <span
                    key={index}
                    className="koi-home-splash-letter"
                    style={{ "--splash-letter-index": index } as CSSProperties}
                  >
                    {letter}
                  </span>
                ))}
              </span>
            </span>
          ))}
        </span>
      ))}
    </span>
  );
}

export function ModeHomeSurface({
  onOpenDiscover,
  hasActivity = false,
  readinessSurface = null,
}: {
  onOpenDiscover?: () => void;
  hasActivity?: boolean;
  readinessSurface?: ReactNode;
}) {
  const { data: connections } = useConnections();
  const pendingNewChatMode = useChatStore((state) => state.pendingNewChatMode);
  const remoteRuntimeUrl = useUIStore((state) => state.remoteRuntimeUrl);
  const theme = useUIStore((state) => state.theme);
  // The Pond theme sets the logo inside a ring of swimming koi.
  const visualTheme = useUIStore((state) => state.visualTheme);
  const [homeSplashText] = useState(() => pickHomeSplashText());
  const libraryPresence = useLibraryPresence();
  // Same query RecentChats reads, so this costs no extra request.
  const { data: recentChatSummaries } = useRecentChatSummaries(3);
  const hasChats = (recentChatSummaries?.length ?? 0) > 0;
  const languageConnections = useMemo(
    () =>
      filterLanguageGenerationConnections(
        (connections ?? []) as Array<{
          id: string;
          provider?: string;
          model?: string | null;
          hasApiKey?: boolean | null;
        }>,
      ).filter((connection) => !!connection.id && isConnectionReadyToReply(connection)),
    [connections],
  );
  const hasLanguageConnections = languageConnections.length > 0;
  const homeSuggestions = getHomeSuggestions({
    needsServerSetup: !hasEmbeddedTauriRuntime() && !remoteRuntimeUrl.trim(),
    hasLanguageModel: hasLanguageConnections,
    libraryIsEmpty: libraryPresence.isEmpty === true,
    hasActivity,
  });

  const runHomeSuggestion = (destination: HomeSuggestionDestination) => {
    if (destination === "discover") return onOpenDiscover?.();
    const ui = useUIStore.getState();
    if (destination === "connect-model") return ui.openRightPanel("connections");
    ui.openRightPanel("settings");
    ui.setSettingsTab(destination === "library-import" ? "import" : "advanced");
  };

  const handleQuickStart = useCallback((mode: QuickStartMode) => {
    useSetupJourneyStore.getState().begin(mode);
    useChatStore.getState().setPendingNewChatMode(mode);
  }, []);

  const showQuickStartEntranceEffects = true;

  // Pond theme: Deki sits in the middle of the koi ring and explains the mode
  // card you point at (hover or keyboard focus), hopping once each time.
  const isPond = visualTheme === "pond";
  const [hintedMode, setHintedMode] = useState<QuickStartMode | null>(null);
  const [dekiHopping, setDekiHopping] = useState(false);
  useEffect(() => {
    if (!hintedMode) {
      setDekiHopping(false);
      return;
    }
    setDekiHopping(true);
    const timer = window.setTimeout(() => setDekiHopping(false), DEKI_HOP_MS);
    return () => window.clearTimeout(timer);
  }, [hintedMode]);
  const setModeHint = (mode: QuickStartMode, active: boolean) =>
    setHintedMode((current) => (active ? mode : current === mode ? null : current));

  const recentChats = (
    <section data-home-section="recent-chats" aria-label="Recent chats" className="contents">
      <RecentChats />
    </section>
  );
  // Pond: the setup step still to do (if any) gets a button in Deki's dialogue box.
  const pendingSetupStep = homeSuggestions
    .map((suggestion) => suggestion.destination)
    .find((destination): destination is keyof typeof SETUP_STEP_ACTION_LABELS => destination !== "discover");

  const homeTitle = (
    <h3 className="koi-glow-text de-koi-display-title inline-flex items-center justify-center gap-1 text-2xl font-black sm:gap-2 sm:text-4xl">
      <img src="/koi-mark.svg" alt="" aria-hidden="true" className="h-4 w-8 shrink-0 sm:h-5 sm:w-12" />
      <span>De-Koi</span>
      <img src="/koi-mark.svg" alt="" aria-hidden="true" className="h-4 w-8 shrink-0 -scale-x-100 sm:h-5 sm:w-12" />
    </h3>
  );

  const splash = (
    <p className="koi-home-splash">
      {/* aria-label is not allowed on a plain <p>; screen readers get the text once, here. */}
      <span className="sr-only">Launch splash: {homeSplashText}</span>
      <HomeSplashLetters text={homeSplashText} />
    </p>
  );

  return (
    <>
      <div
        data-component="ChatArea.EmptyState"
        className="koi-pond-surface flex min-w-0 flex-1 flex-col items-center overflow-y-auto overflow-x-hidden p-3 sm:p-5 lg:p-6"
      >
        <div className="flex w-full max-w-3xl min-w-0 flex-1 flex-col items-center gap-4 py-3 sm:gap-5 sm:py-5 lg:pt-6 lg:pb-7">
          <section data-home-section="readiness" aria-label="Setup readiness" className="contents">
            {readinessSurface}
          </section>

          {/* Pond shows recent chats under the mode choices instead. */}
          {!isPond && recentChats}

          <section data-home-section="mode-cards" aria-label="Start a chat" className="contents">
            <div className="koi-home-hero relative flex flex-col items-center gap-4 sm:gap-5">
              {isPond ? (
                <>
                  {homeTitle}
                  <HomeKoiRing>
                    {/* deki-steady.svg squishes on its own (and stops for reduced motion).
                        Its squish can't be switched off from outside the file, so low-power
                        mode shows the still deki.svg instead (pond.css swaps them). */}
                    <span className={cn("koi-ring-deki", dekiHopping && "koi-ring-deki-hop")}>
                      <img src="/deki-steady.svg" alt="Deki-senpai" draggable={false} className="koi-ring-deki-live" />
                      <img src="/deki.svg" alt="Deki-senpai" draggable={false} className="koi-ring-deki-still" />
                    </span>
                    {splash}
                  </HomeKoiRing>
                  {/* A visual-novel dialogue box: Deki's nameplate, their line ending in a
                      ▼ cue, and a small quick menu (the pending setup step, and Discover). */}
                  <div className="deki-home-dialogue">
                    <span className="deki-home-nameplate">Deki-senpai</span>
                    <p className="deki-home-bubble">
                      {getDekiHomeLine({ activeMode: hintedMode, nextStep: homeSuggestions[0]?.destination })}
                      <span className="deki-home-next" aria-hidden="true">
                        ▼
                      </span>
                    </p>
                    <div className="deki-home-actions">
                      {pendingSetupStep && (
                        <button
                          type="button"
                          className="deki-home-action deki-home-action-primary"
                          onClick={() => runHomeSuggestion(pendingSetupStep)}
                        >
                          {SETUP_STEP_ACTION_LABELS[pendingSetupStep]}
                        </button>
                      )}
                      <button type="button" className="deki-home-action" onClick={() => runHomeSuggestion("discover")}>
                        Discover
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  {/* The logo's outline is ink on a light page and cream on a dark one, following
                      De-Koi's own theme setting (not the computer's). */}
                  <img
                    src={theme === "light" ? "/de-koi-logo.svg" : "/de-koi-logo-dark.svg"}
                    alt="De-Koi"
                    width={96}
                    height={96}
                    decoding="async"
                    className="koi-home-logo h-16 w-16 sm:h-24 sm:w-24"
                  />
                  {splash}
                  <div className="text-center">
                    {homeTitle}
                    <p className="mt-2 max-w-md text-sm leading-relaxed text-[var(--foreground)]/80 sm:mt-3 sm:text-lg">
                      {hasChats
                        ? "Pick up a recent chat, or start something new"
                        : "To get started, choose the type of chat you'd like to have with the AI"}
                    </p>
                  </div>
                </>
              )}
            </div>

            {isPond ? (
              <HomeModeChoices onPick={handleQuickStart} onPrewarm={prewarmQuickStartMode} onHint={setModeHint} />
            ) : (
              <div
                className={cn(
                  "grid w-full max-w-[22rem] min-w-0 grid-cols-2 gap-2 px-0 @xl:max-w-[42rem] @xl:grid-cols-4 @xl:gap-4",
                  showQuickStartEntranceEffects && "stagger-children",
                )}
              >
                <QuickStartCard
                  icon={<MessageSquare size="1.125rem" />}
                  label="Conversation"
                  subtitle="Spend time with a companion"
                  bg="linear-gradient(135deg, #ff9a66 0%, #ff7a4a 54%, #9c3c27 100%)"
                  iconColor="#fff4e8"
                  labelColor="#ff8957"
                  shadowColor="rgba(255,137,87,0.2)"
                  tooltip="General chat with one or more characters, or a model itself"
                  onPrewarm={() => prewarmQuickStartMode("conversation")}
                  onClick={() => handleQuickStart("conversation")}
                />
                <QuickStartCard
                  icon={<BookOpen size="1.125rem" />}
                  label="Roleplay"
                  subtitle="Step into a scene together"
                  bg="linear-gradient(135deg, #5ce7df 0%, #22b8b5 52%, #086873 100%)"
                  iconColor="#f4eadb"
                  labelColor="#52e1da"
                  shadowColor="rgba(82,225,218,0.16)"
                  tooltip="For roleplaying or creative writing with one or more characters"
                  onPrewarm={() => prewarmQuickStartMode("roleplay")}
                  onClick={() => handleQuickStart("roleplay")}
                />
                <QuickStartCard
                  icon={<Feather size="1.125rem" />}
                  label="Fanfic"
                  subtitle="Write and shape a story"
                  bg="linear-gradient(135deg, #ffb7c9 0%, #e0607e 55%, #7a2a40 100%)"
                  iconColor="#fff4f6"
                  labelColor="#f08aa6"
                  shadowColor="rgba(240,138,166,0.18)"
                  tooltip="Request a fanfic: fandom, ships, rating, and tropes, then read it chapter by chapter"
                  onPrewarm={() => prewarmQuickStartMode("fanfic")}
                  onClick={() => handleQuickStart("fanfic")}
                />
                <QuickStartCard
                  icon={<Orbit size="1.125rem" />}
                  label="Trance"
                  subtitle="Settle into a guided session"
                  bg="linear-gradient(135deg, #c4b5ff 0%, #8065f0 55%, #33246e 100%)"
                  iconColor="#f3efff"
                  labelColor="#a993ff"
                  shadowColor="rgba(169,147,255,0.18)"
                  tooltip="A hypnosis session in a character's voice: pick the feel and length, then read it one line at a time"
                  onPrewarm={() => prewarmQuickStartMode("trance")}
                  onClick={() => handleQuickStart("trance")}
                />
              </div>
            )}
          </section>

          {isPond && recentChats}

          {/* Pond folds these into Deki's dialogue box (its quick menu). */}
          {!isPond && (
            <section data-home-section="suggestions" aria-labelledby="home-next-steps" className="w-full max-w-[32rem]">
              <h4
                id="home-next-steps"
                className="mb-2 px-1 text-center text-xs font-bold uppercase tracking-[0.16em] text-[var(--muted-foreground)]"
              >
                Next steps
              </h4>
              <div className="flex flex-wrap justify-center gap-2">
                {homeSuggestions.map((suggestion) => {
                  const Icon =
                    suggestion.destination === "server-setup"
                      ? Server
                      : suggestion.destination === "connect-model"
                        ? Plug
                        : suggestion.destination === "library-import"
                          ? Import
                          : Compass;
                  // Nothing replies until a model is connected, so that step stands out from the optional ones.
                  const blocking =
                    suggestion.destination === "connect-model" || suggestion.destination === "server-setup";
                  const isSingleDiscover = homeSuggestions.length === 1 && suggestion.destination === "discover";
                  return (
                    <button
                      key={suggestion.destination}
                      type="button"
                      data-home-suggestion={suggestion.destination}
                      onClick={() => runHomeSuggestion(suggestion.destination)}
                      className={cn(
                        "group rounded-xl border text-left shadow-sm transition-all hover:-translate-y-0.5 hover:border-[var(--primary)]/45 hover:bg-[var(--primary)]/7",
                        isSingleDiscover
                          ? "flex w-full max-w-[26rem] items-center gap-3 px-4 py-3"
                          : "min-h-24 w-full p-3 @md:w-[calc(50%-0.25rem)] @xl:w-[calc(33.333%-0.34rem)]",
                        blocking
                          ? "border-[var(--primary)]/55 bg-[var(--primary)]/10"
                          : "border-[var(--border)] bg-[var(--card)]/70",
                      )}
                    >
                      <Icon
                        size="1rem"
                        className={cn(
                          "shrink-0 text-[var(--primary)] transition-transform group-hover:scale-110",
                          !isSingleDiscover && "mb-2",
                        )}
                        aria-hidden
                      />
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold text-[var(--foreground)]">{suggestion.label}</span>
                        <span className="mt-0.5 block text-xs leading-snug text-[var(--muted-foreground)]">
                          {suggestion.description}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Pond closes Home with the lotus (a pause). The project notices, licence links, credits and the
              tour now live in Help ("About De-Koi"). */}
          {isPond && (
            <footer className="mt-auto flex w-full justify-center pt-2">
              <LotusDivider />
            </footer>
          )}
        </div>
      </div>
      {pendingNewChatMode && (
        <NewChatConnectionGate
          mode={pendingNewChatMode}
          onClose={() => useChatStore.getState().setPendingNewChatMode(null)}
        />
      )}
    </>
  );
}

function QuickStartCard({
  icon,
  label,
  subtitle,
  bg,
  iconColor = "#0a0a0a",
  labelColor,
  shadowColor,
  onClick,
  onPrewarm,
  comingSoon,
  tooltip,
}: {
  icon: ReactNode;
  label: string;
  subtitle?: string;
  bg: string;
  iconColor?: string;
  labelColor?: string;
  shadowColor?: string;
  onClick?: () => void;
  onPrewarm?: () => void;
  comingSoon?: boolean;
  tooltip?: string;
}) {
  const [showComingSoon, setShowComingSoon] = useState(false);

  const handleClick = () => {
    if (comingSoon && !onClick) {
      setShowComingSoon(true);
      setTimeout(() => setShowComingSoon(false), 1500);
      return;
    }
    onPrewarm?.();
    onClick?.();
  };

  const quickStartStyle = {
    "--quick-start-label": labelColor ?? "var(--muted-foreground)",
    "--quick-start-border": labelColor ?? "var(--border)",
    "--quick-start-shadow": shadowColor ?? "rgba(255,137,87,0.12)",
  } as CSSProperties;

  return (
    <button
      type="button"
      onClick={handleClick}
      onPointerEnter={onPrewarm}
      onFocus={onPrewarm}
      title={tooltip}
      aria-label={`${comingSoon && !onClick ? "Show status for" : "Start"} ${label} chat`}
      className={cn(
        "koi-start-card group card-3d-tilt btn-scanlines koi-ripple relative flex w-full flex-col items-center justify-center gap-2 overflow-hidden rounded-xl border p-2.5 text-center transition-all",
        "aspect-square min-h-[6rem] @xl:gap-3 @xl:p-5",
        "cursor-pointer hover:-translate-y-1",
      )}
      style={quickStartStyle}
    >
      {showComingSoon && (
        <span className="absolute -top-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-[var(--secondary)] px-2 py-0.5 text-[0.5625rem] font-semibold uppercase tracking-wider text-[var(--muted-foreground)] shadow-md animate-fade-in-up">
          Coming Soon
        </span>
      )}
      <div
        className="koi-start-icon flex h-10 w-10 items-center justify-center rounded-xl transition-transform group-hover:scale-110 @xl:h-16 @xl:w-16 @xl:rounded-2xl"
        style={{ background: bg, color: iconColor }}
      >
        {icon}
      </div>
      <span className="koi-start-label text-[0.7rem] font-bold @xl:text-base">{label}</span>
      {subtitle && (
        <span className="hidden max-w-[14ch] text-xs leading-snug text-[var(--muted-foreground)] @xl:block">
          {subtitle}
        </span>
      )}
    </button>
  );
}
