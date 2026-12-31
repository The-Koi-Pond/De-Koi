import { useEffect, useMemo, useRef, useState } from "react";
import { FolderOpen, Loader2, Orbit, Play, RefreshCw, Share2, SlidersHorizontal, Trash2 } from "lucide-react";
import { useChatSurfaceCharacterSummariesByIds } from "../../../catalog/characters/index";
import { useChat } from "../../../catalog/chats/index";
import type { TranceAfter, TranceFinish, TranceState } from "../../../../engine/contracts/types/trance";
import { scriptHasExits } from "../../../../engine/modes/trance/beats";
import { readTranceDraftPitches } from "../../../../engine/modes/trance/from-chat";
import { readTranceSource } from "../../../../engine/modes/trance/source";
import { readSourceUncardedNames } from "../../../../engine/shared/source-cast";
import {
  TRANCE_ENDING_LABELS,
  defaultTranceRequest,
  tranceChapters,
  tranceEstimatedMinutes,
  tranceStage,
  tranceTagSummary,
} from "../../../../engine/modes/trance/request";
import { showConfirmDialog } from "../../../../shared/lib/app-dialogs";
import { toUserMessage } from "../../../../shared/lib/error-message";
import { cn } from "../../../../shared/lib/utils";
import { useChatStore } from "../../../../shared/stores/chat.store";
import { useUIStore } from "../../../../shared/stores/ui.store";
import {
  shareTranceSession,
  useOpenSharedTrance,
  useTranceChapterDelete,
  useTranceChapterWrite,
  useTranceChat,
  useTranceRecordRun,
  useTranceRequestSave,
  useTranceScript,
} from "../hooks/use-trance";
import { tranceCharacterColors } from "../lib/trance-colors";
import { TranceNextChapterCard } from "./TranceNextChapterCard";
import { TrancePlayer } from "./TrancePlayer";
import { TranceRequestForm, type TranceRequestSubmit } from "./TranceRequestForm";
import { TranceSessionOptions } from "./TranceSessionOptions";
import { TranceStartFromChat } from "./TranceStartFromChat";
import { MakeFromThisButton, MakeFromThisDialog } from "../../shared/chat-ui/index";
import { useDiscardUntouchedNewChat } from "../../shared/chat-ui/new-chat-drafts";

export interface TranceModeRouteProps {
  activeChatId: string;
}

function errorText(error: unknown, fallback: string): string | null {
  if (!error) return null;
  if (error instanceof DOMException && error.name === "AbortError") return null;
  return toUserMessage(error, { fallback });
}

const FINISH_LABELS: Record<TranceFinish, string> = {
  completed: "Finished",
  gentle: "Woke early",
  calm: "Left through the calm exit",
  stop: "Stopped",
};

function PastRuns({ state }: { state: TranceState }) {
  if (state.runs.length === 0) return null;
  return (
    <section className="w-full rounded-xl border border-[var(--border)] bg-[var(--card)] p-3">
      <h3 className="mb-2 text-sm font-bold text-[var(--foreground)]">Past runs</h3>
      <ul className="flex flex-col gap-2">
        {state.runs.slice(0, 5).map((run) => (
          <li key={run.at} className="text-sm text-[var(--foreground)]">
            <span className="font-semibold">{FINISH_LABELS[run.finishedBy]}</span>
            {run.rating !== null && <span className="text-[var(--muted-foreground)]"> · felt {run.rating}/10</span>}
            {run.fullyAwake === false && <span className="text-[var(--muted-foreground)]"> · needed waking more</span>}
            {run.seconds !== null && (
              <span className="text-[var(--muted-foreground)]">
                {" "}
                · took {Math.max(1, Math.round(run.seconds / 60))} min
              </span>
            )}
            {run.at && <span className="text-[var(--muted-foreground)]"> · {new Date(run.at).toLocaleString()}</span>}
            {run.note && <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">{run.note}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Lets someone open a session a friend shared, instead of filling in the form. */
function OpenSharedTrance({ chatId }: { chatId: string }) {
  const openShared = useOpenSharedTrance(chatId);
  const input = useRef<HTMLInputElement>(null);
  const error = errorText(openShared.error, "That shared script couldn't be opened.");
  return (
    <div className="mx-auto flex w-full max-w-xl flex-wrap items-center justify-center gap-x-2 gap-y-1 px-4 pt-4 text-center">
      <p className="text-sm text-[var(--muted-foreground)]">Got a script from a friend?</p>
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) openShared.mutate(file);
        }}
      />
      <button
        type="button"
        disabled={openShared.isPending}
        onClick={() => input.current?.click()}
        className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm text-[var(--foreground)] disabled:opacity-60"
      >
        {openShared.isPending ? (
          <Loader2 size="0.875rem" className="animate-spin" aria-hidden="true" />
        ) : (
          <FolderOpen size="0.875rem" aria-hidden="true" />
        )}
        Open a shared script
      </button>
      {error && (
        <p role="alert" className="w-full text-sm text-[var(--foreground)]">
          {error}
        </p>
      )}
    </div>
  );
}

export function TranceModeRoute({ activeChatId }: TranceModeRouteProps) {
  const { chat, state, isLoading, error } = useTranceChat(activeChatId);
  const saveRequest = useTranceRequestSave(activeChatId);
  const script = useTranceScript(activeChatId);
  const writeChapter = useTranceChapterWrite(activeChatId);
  const deleteChapter = useTranceChapterDelete(activeChatId);
  const recordRun = useTranceRecordRun(activeChatId);
  const [editing, setEditing] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [makeFromOpen, setMakeFromOpen] = useState(false);
  const [selectedChapter, setSelectedChapter] = useState<number | null>(null);
  const viewMode = useUIStore((state) => state.tranceViewMode);
  const setViewMode = useUIStore((state) => state.setTranceViewMode);
  const backdrop = useUIStore((state) => state.tranceBackdrop);
  const voiceMode = useUIStore((state) => state.tranceVoice);
  const setVoiceMode = useUIStore((state) => state.setTranceVoice);
  const pace = useUIStore((state) => state.trancePace);
  const buttonWords = useUIStore((state) => state.tranceButtonWords);
  const ambience = useUIStore((state) => state.tranceAmbience);
  const ambienceVolume = useUIStore((state) => state.tranceAmbienceVolume);
  const stage = tranceStage(state);
  const chapters = useMemo(() => tranceChapters(state), [state]);
  const activeChapter = useMemo(() => {
    if (chapters.length === 0) return null;
    if (selectedChapter !== null) {
      const matched = chapters.find((chapter) => chapter.number === selectedChapter);
      if (matched) return matched;
    }
    return chapters[chapters.length - 1]!;
  }, [chapters, selectedChapter]);
  const activeIndex = activeChapter ? chapters.findIndex((chapter) => chapter.number === activeChapter.number) : -1;
  const hasNextChapter = activeIndex >= 0 && activeIndex < chapters.length - 1;
  const characterIds = useMemo(() => chat?.characterIds ?? [], [chat?.characterIds]);
  // A session made from a chat, roleplay or fic: it opens on ideas drawn from it, and new ideas keep drawing on it
  // while that chat is still here.
  const draftIdeas = useMemo(() => readTranceDraftPitches(chat?.metadata), [chat?.metadata]);
  const source = useMemo(() => readTranceSource(chat?.metadata), [chat?.metadata]);
  const { data: sourceChat } = useChat(source?.chatId ?? null);
  const sourceName = sourceChat ? sourceChat.name?.trim() || source?.name || "your chat" : null;
  const { data: characterRows } = useChatSurfaceCharacterSummariesByIds(characterIds, characterIds.length > 0);
  const loadedCharacters =
    (characterRows as Array<{ data?: { name?: string; extensions?: unknown } }> | undefined) ?? [];
  const guide = loadedCharacters[0];
  const castNames = loadedCharacters.map((row) => row?.data?.name?.trim()).filter((name): name is string => !!name);
  const formattedCastName =
    castNames.length === 0
      ? ""
      : castNames.length === 1
        ? castNames[0]!
        : castNames.length === 2
          ? `${castNames[0]} & ${castNames[1]}`
          : `${castNames.slice(0, -1).join(", ")} & ${castNames[castNames.length - 1]}`;
  // The linked card name(s), or the name a shared session came with.
  const guideName = formattedCastName || state?.guideName || "";
  const characterName = guideName || "Your guide";
  const colors = useMemo(() => tranceCharacterColors(guide?.data?.extensions), [guide?.data?.extensions]);

  useEffect(() => {
    if (chat) useChatStore.getState().setActiveChat(chat);
  }, [chat]);

  useEffect(() => {
    setSelectedChapter(null);
    setPlaying(false);
    setEditing(false);
  }, [activeChatId]);

  // Started with New and left on the session form with nothing saved (no request or guide): drop it.
  useDiscardUntouchedNewChat(
    activeChatId,
    !isLoading && !!chat && stage === "request" && !saveRequest.isPending && characterIds.length === 0,
  );

  if (isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-[var(--muted-foreground)]">
        <Loader2 className="animate-spin" aria-hidden="true" />
        <span className="sr-only">Loading the session</span>
      </div>
    );
  }
  if (error || !chat) {
    return (
      <p role="alert" className="p-6 text-sm text-[var(--foreground)]">
        {errorText(error, "This session couldn't be loaded.") ?? "This session couldn't be loaded."}
      </p>
    );
  }

  if (playing && activeChapter) {
    // The session covers the whole app: one line on a quiet screen, nothing else to read.
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Script player"
        className="fixed inset-0 z-[100] flex flex-col overflow-y-auto pt-[env(safe-area-inset-top)]"
      >
        <TrancePlayer
          key={`${activeChapter.id}:${activeChapter.script.createdAt}`}
          script={activeChapter.script}
          style={activeChapter.request.style}
          ending={activeChapter.request.ending}
          chapterLabel={chapters.length > 1 ? `Chapter ${activeChapter.number} of ${chapters.length}` : undefined}
          hasNextChapter={hasNextChapter}
          onNextChapter={
            hasNextChapter
              ? () => {
                  const nextChapter = chapters[activeIndex + 1];
                  if (nextChapter) setSelectedChapter(nextChapter.number);
                }
              : undefined
          }
          saving={recordRun.isPending}
          saveError={errorText(recordRun.error, "That couldn't be saved. Try again.")}
          onFinish={(after: TranceAfter) => recordRun.mutate(after, { onSuccess: () => setPlaying(false) })}
          onClose={() => setPlaying(false)}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          onVoiceModeChange={setVoiceMode}
          backdrop={backdrop}
          voiceMode={voiceMode}
          pace={pace}
          buttonWords={buttonWords}
          characterId={characterIds[0] ?? null}
          characterName={characterName}
          colors={colors}
          ambience={ambience}
          ambienceVolume={ambienceVolume}
        />
      </div>
    );
  }

  const submit = (input: TranceRequestSubmit) => {
    script.reset();
    saveRequest.mutate(
      {
        request: input.request,
        connectionId: input.connectionId,
        characterId: input.characterId,
        characterIds: input.characterIds,
        personaId: input.personaId,
      },
      {
        onSuccess: () => {
          setEditing(false);
          script.mutate();
        },
      },
    );
  };

  if (stage === "request" || editing) {
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {stage === "request" && draftIdeas.length === 0 && (
          <>
            <TranceStartFromChat chatId={activeChatId} />
            <OpenSharedTrance chatId={activeChatId} />
          </>
        )}
        <TranceRequestForm
          // Basing the session on a chat brings a new guide and ideas: the form starts again with them.
          key={source?.chatId ?? "own"}
          initial={state?.request ?? defaultTranceRequest()}
          initialCharacterId={characterIds[0] ?? null}
          initialCharacterIds={characterIds}
          initialPersonaId={chat.personaId ?? null}
          initialConnectionId={chat.connectionId ?? null}
          submitting={saveRequest.isPending}
          error={errorText(saveRequest.error, "The session couldn't be saved. Try again.")}
          onSubmit={submit}
          initialPath={stage === "request" ? null : "build"}
          initialIdeas={stage === "request" ? draftIdeas : []}
          sourceChatId={sourceChat ? source!.chatId : null}
          sourceName={sourceName}
          onCancel={stage === "request" ? undefined : () => setEditing(false)}
        />
      </div>
    );
  }

  const request = activeChapter?.request ?? state!.request;
  const activeScript = activeChapter?.script ?? state?.script ?? null;
  const writeError = errorText(script.error, "The session couldn't be written. Try again.");
  const chapterWriteError = errorText(writeChapter.error, "The chapter couldn't be written. Try again.");
  const chapterDeleteError = errorText(deleteChapter.error, "That chapter couldn't be deleted. Try again.");
  const isRewritingChapter = writeChapter.isPending && writeChapter.variables?.rewriteChapterNumber !== undefined;
  const isAppendingChapter = writeChapter.isPending && writeChapter.variables?.rewriteChapterNumber === undefined;
  const anyWriting = script.isPending || writeChapter.isPending || deleteChapter.isPending;
  const minutes =
    activeScript && (!activeScript.beats || activeScript.beats.length === 0)
      ? tranceEstimatedMinutes(activeScript.lines.length, activeScript.linesPerMinute)
      : request.minutes;
  const multiChapter = chapters.length > 1;
  const headingTitle = activeChapter?.title || state!.request.pitch?.title || characterName;
  const lastChapterRequest = chapters[chapters.length - 1]?.request ?? state!.request;

  const handleChangeSettings = async () => {
    if (multiChapter) {
      const ok = await showConfirmDialog({
        title: "Start this script over?",
        message: `Changing the script setup will replace all ${chapters.length} chapters. To adjust just one chapter, use Request Chapter ${chapters.length + 1} below.`,
        confirmLabel: "Start over",
        cancelLabel: "Keep chapters",
        tone: "destructive",
      });
      if (!ok) return;
    }
    setEditing(true);
  };

  const handleDeleteChapter = async () => {
    if (!activeChapter || !multiChapter) return;
    const ok = await showConfirmDialog({
      title: `Delete Chapter ${activeChapter.number}?`,
      message: `Chapter ${activeChapter.number}${activeChapter.title ? ` (${activeChapter.title})` : ""} will be removed and the remaining chapters will be renumbered.`,
      confirmLabel: "Delete chapter",
      cancelLabel: "Cancel",
      tone: "destructive",
    });
    if (!ok) return;
    deleteChapter.mutate(activeChapter.number, {
      onSuccess: (nextState) => {
        const remaining = tranceChapters(nextState);
        setSelectedChapter(Math.min(activeChapter.number, remaining.length));
      },
    });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto flex w-full max-w-xl flex-col items-center gap-4 px-4 py-8 text-center">
        <Orbit size="2rem" className="text-[var(--primary)]" aria-hidden="true" />
        <div>
          <h2 className="text-lg font-bold text-[var(--foreground)]">
            {multiChapter && activeChapter
              ? `Chapter ${activeChapter.number}${activeChapter.title ? `: ${activeChapter.title}` : ""}`
              : headingTitle}
          </h2>
          {(state!.request.pitch || multiChapter) && (
            <p className="text-sm text-[var(--muted-foreground)]">with {characterName}</p>
          )}
          {!multiChapter && state!.request.pitch?.summary && (
            <p className="mx-auto mt-1 max-w-md text-sm text-[var(--foreground)]">{state!.request.pitch.summary}</p>
          )}
          {multiChapter && activeChapter?.notes && (
            <p className="mx-auto mt-1 max-w-md text-xs text-[var(--muted-foreground)]">{activeChapter.notes}</p>
          )}
          <p className="mt-1 text-sm text-[var(--muted-foreground)]">
            {tranceTagSummary(request)} · about {minutes} min · {TRANCE_ENDING_LABELS[request.ending]}
          </p>
        </div>

        {multiChapter && (
          <nav
            aria-label="Script chapters"
            className="flex w-full flex-wrap items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--card)] p-2.5"
          >
            {chapters.map((chapter) => {
              const selected = activeChapter?.number === chapter.number;
              return (
                <button
                  key={chapter.id}
                  type="button"
                  disabled={anyWriting}
                  aria-current={selected ? "page" : undefined}
                  onClick={() => setSelectedChapter(chapter.number)}
                  className={cn(
                    "max-w-[14rem] truncate rounded-full border px-3 py-1.5 text-xs transition-colors disabled:opacity-50",
                    selected
                      ? "border-[var(--primary)] bg-[var(--primary)]/15 font-semibold text-[var(--foreground)]"
                      : "border-[var(--border)] bg-[var(--secondary)]/40 text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
                  )}
                  title={chapter.title ? `Chapter ${chapter.number}: ${chapter.title}` : `Chapter ${chapter.number}`}
                >
                  Ch. {chapter.number}
                  {chapter.title ? ` · ${chapter.title}` : ""}
                </button>
              );
            })}
          </nav>
        )}

        {script.isPending || isRewritingChapter ? (
          <div className="flex flex-col items-center gap-3 py-4" role="status">
            <Loader2 className="animate-spin text-[var(--primary)]" aria-hidden="true" />
            <p className="text-sm text-[var(--foreground)]">
              {isRewritingChapter && activeChapter
                ? `Rewriting Chapter ${activeChapter.number}…`
                : "Writing your script…"}
            </p>
            <p className="text-xs text-[var(--muted-foreground)]">
              Get comfortable. Longer sessions take a little longer to write.
            </p>
            <button
              type="button"
              onClick={() => (isRewritingChapter ? writeChapter.stop() : script.stop())}
              className="rounded-lg px-3 py-1.5 text-sm text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            >
              Stop
            </button>
          </div>
        ) : stage === "ready" ? (
          <>
            <TranceSessionOptions characterId={characterIds[0] ?? null} characterName={characterName} />
            <p className="max-w-md text-sm text-[var(--muted-foreground)]">
              Settle in somewhere comfortable.{" "}
              {viewMode === "full"
                ? "Scroll through the whole script at your own pace."
                : voiceMode === "eyes-closed"
                  ? "Close your eyes whenever you like and listen; each beat follows by itself."
                  : pace === "auto"
                    ? "Each beat moves on by itself; pause at the top if you want a moment."
                    : "Read each beat as it comes and press the button (or Space) to go on."}{" "}
              {scriptHasExits(activeScript) ||
              request.style === "trance" ||
              ((!activeScript?.beats || activeScript.beats.length === 0) && (activeScript?.lines.length ?? 0) > 0) ? (
                <>
                  <strong className="font-semibold text-[var(--foreground)]">I need out</strong> is always at the top if
                  you want to stop. It stays dim so it won't catch your eye, and it always works.
                </>
              ) : (
                <>
                  <strong className="font-semibold text-[var(--foreground)]">Done</strong> is always at the top (or
                  press Escape) whenever you want to close.
                </>
              )}
            </p>
            <button
              type="button"
              disabled={anyWriting}
              onClick={() => {
                recordRun.reset();
                setPlaying(true);
              }}
              className="inline-flex items-center gap-2 rounded-full bg-[var(--primary)] px-8 py-3 text-base font-semibold text-[var(--primary-foreground)] disabled:opacity-50"
            >
              <Play size="1.125rem" aria-hidden="true" />
              {multiChapter && activeChapter ? `Play Chapter ${activeChapter.number}` : "Start"}
            </button>
          </>
        ) : (
          <div className="flex flex-col items-center gap-3 py-2">
            {writeError ? (
              <p role="alert" className="text-sm text-[var(--foreground)]">
                {writeError}
              </p>
            ) : (
              <p className="text-sm text-[var(--muted-foreground)]">This session hasn't been written yet.</p>
            )}
            <button
              type="button"
              onClick={() => script.mutate()}
              className="rounded-full bg-[var(--primary)] px-6 py-2.5 text-sm font-semibold text-[var(--primary-foreground)]"
            >
              Write the session
            </button>
          </div>
        )}

        {!script.isPending && !isRewritingChapter && (
          <div className="flex flex-wrap justify-center gap-2">
            {stage === "ready" && activeChapter && (
              <button
                type="button"
                disabled={anyWriting}
                onClick={() =>
                  multiChapter ? writeChapter.mutate({ rewriteChapterNumber: activeChapter.number }) : script.mutate()
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm text-[var(--foreground)] disabled:opacity-50"
              >
                <RefreshCw size="0.875rem" aria-hidden="true" />
                {multiChapter ? `Rewrite Chapter ${activeChapter.number}` : "New script, same settings"}
              </button>
            )}
            {stage === "ready" && multiChapter && activeChapter && (
              <button
                type="button"
                disabled={anyWriting}
                onClick={() => void handleDeleteChapter()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm text-[var(--foreground)] disabled:opacity-50"
              >
                <Trash2 size="0.875rem" aria-hidden="true" />
                Delete chapter
              </button>
            )}
            {stage === "ready" && state && (
              <button
                type="button"
                disabled={anyWriting}
                onClick={() => shareTranceSession(state, guideName, castNames)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm text-[var(--foreground)] disabled:opacity-50"
              >
                <Share2 size="0.875rem" aria-hidden="true" />
                Share
              </button>
            )}
            <button
              type="button"
              disabled={anyWriting}
              onClick={() => void handleChangeSettings()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm text-[var(--foreground)] disabled:opacity-50"
            >
              <SlidersHorizontal size="0.875rem" aria-hidden="true" />
              {multiChapter ? "Start over" : "Change settings"}
            </button>
            {/* Turn this script into a fic, roleplay, chat or follow-up script. */}
            {stage === "ready" && (
              <MakeFromThisButton onClick={() => setMakeFromOpen(true)} className="py-1.5 text-sm" />
            )}
          </div>
        )}
        <MakeFromThisDialog
          open={makeFromOpen}
          onClose={() => setMakeFromOpen(false)}
          source={{
            id: activeChatId,
            mode: "trance",
            characterIds,
            castNames:
              characterIds.length === 0
                ? readSourceUncardedNames(chat as unknown as Record<string, unknown>)
                : undefined,
          }}
        />
        {stage === "ready" && writeError && (
          <p role="alert" className="text-sm text-[var(--foreground)]">
            {writeError}
          </p>
        )}
        {stage === "ready" && isRewritingChapter === false && chapterDeleteError && (
          <p role="alert" className="text-sm text-[var(--foreground)]">
            {chapterDeleteError}
          </p>
        )}
        {stage === "ready" && chapters.length > 0 && characterIds.length > 0 && (
          <TranceNextChapterCard
            nextNumber={chapters.length + 1}
            previousRequest={lastChapterRequest}
            writing={isAppendingChapter}
            disabled={script.isPending || isRewritingChapter || deleteChapter.isPending}
            error={isRewritingChapter ? null : chapterWriteError}
            onWrite={(input, onSuccess) =>
              writeChapter.mutate(input, {
                onSuccess: ({ chapter }) => {
                  setSelectedChapter(chapter.number);
                  onSuccess();
                },
              })
            }
            onStop={writeChapter.stop}
          />
        )}
        {state && <PastRuns state={state} />}
      </div>
    </div>
  );
}
