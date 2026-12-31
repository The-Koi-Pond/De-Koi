import { useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { ArrowLeft, Check, Loader2, PenLine, RefreshCw } from "lucide-react";
import type { FanficOutline, FanficResearch } from "../../../../engine/contracts/types/fanfic";
import type { FanficPlanningPhase } from "../../../../engine/modes/fanfic/research";
import { cn } from "../../../../shared/lib/utils";
import { FanficButton, FanficSection, FanficWaitNote, fanficInputClass } from "./fanfic-ui";

const PLANNING_PHASE_TEXT: Record<FanficPlanningPhase, { title: string; detail: string }> = {
  choosing_searches: { title: "Looking things up…", detail: "Working out what to look up about your story's world." },
  searching: { title: "Reading sources…", detail: "Searching fan wikis and other references." },
  writing_notes: { title: "Writing research notes…", detail: "Pulling out what the story has to get right." },
  finding_quotes: { title: "Finding canon lines…", detail: "Reading pages that quote the characters." },
  writing_sheets: { title: "Writing voice sheets…", detail: "How each character talks, and what they'd never say." },
  outlining: { title: "Planning your fic…", detail: "Working out the title, summary, and chapter beats." },
};

export function FanficPlanning({
  phase,
  error,
  onRetry,
  onCancel,
  onEditRequest,
}: {
  phase: FanficPlanningPhase | null;
  error: string | null;
  onRetry: () => void;
  onCancel: () => void;
  onEditRequest: () => void;
}) {
  const text = PLANNING_PHASE_TEXT[phase ?? "outlining"];
  return (
    <div className="mx-auto flex w-full max-w-md flex-col items-center gap-4 py-16 text-center">
      {error ? (
        <>
          <div role="alert" className="w-full rounded-xl border border-red-400/35 bg-red-500/10 p-4 text-sm">
            <p className="font-semibold text-[var(--foreground)]">Planning needs another try.</p>
            <p className="mt-1 break-words text-[var(--muted-foreground)]">{error}</p>
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            <FanficButton tone="primary" onClick={onRetry}>
              <RefreshCw size="0.9rem" aria-hidden="true" />
              Try again
            </FanficButton>
            <FanficButton onClick={onEditRequest}>
              <ArrowLeft size="0.9rem" aria-hidden="true" />
              Edit request
            </FanficButton>
          </div>
        </>
      ) : (
        <PlanningStatus key={phase ?? "outlining"} title={text.title} detail={text.detail} onCancel={onCancel} />
      )}
    </div>
  );
}

/** Enough rows to show the beats without scrolling at desktop width; resizable either way. */
function textRows(text: string, charsPerRow: number): number {
  return Math.min(10, Math.max(2, Math.ceil(text.length / charsPerRow) + 1));
}

export function FanficResearchSources({ research }: { research: FanficResearch }) {
  if (!research.fromWeb) {
    return (
      <p className="text-xs text-[var(--muted-foreground)]">
        No web pages could be read, so these notes come from the model's own knowledge. Check anything that matters.
      </p>
    );
  }
  return (
    <ul className="flex flex-col gap-0.5 text-xs">
      {research.sources.map((source) => (
        <li key={source.url} className="truncate">
          <a
            href={source.url}
            target="_blank"
            rel="noreferrer noopener"
            className="text-[var(--primary)] underline-offset-2 hover:underline"
          >
            {source.title}
          </a>
        </li>
      ))}
    </ul>
  );
}

function ResearchNotesEditor({
  research,
  notes,
  onChange,
}: {
  research: FanficResearch;
  notes: string;
  onChange: (notes: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const count = research.sources.length;
  return (
    <FanficSection title="Research notes">
      <p className="text-xs text-[var(--muted-foreground)]">
        {research.fromWeb
          ? `Looked up ${count} source${count === 1 ? "" : "s"}. The outline and every chapter use these notes; fix anything that's wrong.`
          : "The outline and every chapter use these notes; fix anything that's wrong."}
      </p>
      <FanficButton onClick={() => setOpen((value) => !value)} aria-expanded={open} className="self-start">
        {open ? "Hide notes" : "Show notes"}
      </FanficButton>
      {open && (
        <>
          <label className="sr-only" htmlFor="fanfic-research-notes">
            Research notes
          </label>
          <textarea
            id="fanfic-research-notes"
            rows={14}
            className={cn(fanficInputClass, "resize-y font-mono text-xs leading-relaxed")}
            value={notes}
            onChange={(event) => onChange(event.target.value)}
          />
          <FanficResearchSources research={research} />
        </>
      )}
    </FanficSection>
  );
}

type OutlineDraftSetter = Dispatch<SetStateAction<FanficOutline>>;

function OutlineTitleFields({
  title,
  onTitleChange,
  draft,
  onChange,
}: {
  title: string;
  onTitleChange: (title: string) => void;
  draft: FanficOutline;
  onChange: OutlineDraftSetter;
}) {
  return (
    <>
      <label className="sr-only" htmlFor="fanfic-outline-title">
        Title
      </label>
      <input
        id="fanfic-outline-title"
        className={cn(fanficInputClass, "text-base font-semibold")}
        value={title}
        onChange={(event) => onTitleChange(event.target.value)}
      />
      <label className="sr-only" htmlFor="fanfic-outline-summary">
        Summary
      </label>
      <textarea
        id="fanfic-outline-summary"
        rows={textRows(draft.summary, 80)}
        className={cn(fanficInputClass, "resize-y leading-relaxed")}
        value={draft.summary}
        onChange={(event) => onChange((current) => ({ ...current, summary: event.target.value }))}
      />
    </>
  );
}

/** One title and beats box per chapter; chapters up to `writtenThrough` are marked as already written. */
function OutlineChapterFields({
  draft,
  onChange,
  writtenThrough = 0,
}: {
  draft: FanficOutline;
  onChange: OutlineDraftSetter;
  writtenThrough?: number;
}) {
  const updateChapter = (index: number, patch: { title?: string; summary?: string }) =>
    onChange((current) => ({
      ...current,
      chapters: current.chapters.map((chapter, chapterIndex) =>
        chapterIndex === index ? { ...chapter, ...patch } : chapter,
      ),
    }));
  return (
    <ol className="flex flex-col gap-2">
      {draft.chapters.map((chapter, index) => (
        <li key={chapter.number} className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-3">
          <div className="flex items-center gap-2">
            <span className="shrink-0 rounded-md bg-[var(--secondary)] px-1.5 py-0.5 text-[0.6875rem] font-bold text-[var(--muted-foreground)]">
              Ch. {chapter.number}
            </span>
            <label className="sr-only" htmlFor={`fanfic-outline-chapter-${chapter.number}`}>
              Chapter {chapter.number} title
            </label>
            <input
              id={`fanfic-outline-chapter-${chapter.number}`}
              className={cn(fanficInputClass, "py-1.5 font-semibold")}
              value={chapter.title}
              onChange={(event) => updateChapter(index, { title: event.target.value })}
            />
            {chapter.number <= writtenThrough && (
              <span className="shrink-0 text-xs text-[var(--muted-foreground)]">written</span>
            )}
          </div>
          <label className="sr-only" htmlFor={`fanfic-outline-chapter-${chapter.number}-summary`}>
            Chapter {chapter.number} beats
          </label>
          <textarea
            id={`fanfic-outline-chapter-${chapter.number}-summary`}
            rows={textRows(chapter.summary, 95)}
            className={cn(fanficInputClass, "mt-2 resize-y text-[0.8125rem] leading-relaxed")}
            value={chapter.summary}
            onChange={(event) => updateChapter(index, { summary: event.target.value })}
          />
        </li>
      ))}
    </ol>
  );
}

/**
 * The reader's outline editor: the whole plan, written chapters included, since every chapter write reads all of
 * it. Saving changes the beats only; written chapters keep their text.
 */
export function FanficOutlineEditor({
  title,
  outline,
  writtenThrough,
  locked,
  onSave,
  onCancel,
}: {
  /** The fic's name, as the chat list shows it. */
  title: string;
  outline: FanficOutline;
  /** Main chapters written so far. */
  writtenThrough: number;
  /** A write is running; saving waits until it ends. */
  locked: boolean;
  /** Resolves true once saved; false leaves the editor open (the reason is already on screen). */
  onSave: (title: string, outline: FanficOutline) => Promise<boolean>;
  onCancel: () => void;
}) {
  // Null until edited, so a rename from the chat list meanwhile isn't undone by saving.
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const [draft, setDraft] = useState<FanficOutline>(outline);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      if (await onSave(titleDraft ?? title, draft)) onCancel();
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs leading-snug text-[var(--muted-foreground)]">
        Every chapter write reads the whole outline, written chapters included. Saving changes the plan only: written
        chapters keep their text until you Redo or rewrite them.
      </p>
      <OutlineTitleFields title={titleDraft ?? title} onTitleChange={setTitleDraft} draft={draft} onChange={setDraft} />
      <OutlineChapterFields draft={draft} onChange={setDraft} writtenThrough={writtenThrough} />
      <div className="flex flex-wrap items-center justify-end gap-2">
        {locked && <p className="text-xs text-[var(--muted-foreground)]">Saving waits until the write ends.</p>}
        <FanficButton onClick={onCancel} disabled={saving}>
          Cancel
        </FanficButton>
        <FanficButton tone="primary" onClick={() => void save()} disabled={saving || locked}>
          {saving ? (
            <Loader2 size="0.9rem" className="animate-spin" aria-hidden="true" />
          ) : (
            <Check size="0.9rem" aria-hidden="true" />
          )}
          Save outline
        </FanficButton>
      </div>
    </div>
  );
}

export function FanficOutlineReview({
  title,
  outline,
  research,
  voicesPanel,
  helperNote,
  saving,
  onApprove,
  onReplan,
  onEditRequest,
}: {
  /** The fic's name, as the chat list shows it. */
  title: string;
  outline: FanficOutline;
  research: FanficResearch | null;
  /** The fic's voice sheets, editable here before chapter 1. */
  voicesPanel?: ReactNode;
  /** Where this helper last ran for this fic, and why (Helper Models). */
  helperNote?: ReactNode;
  saving: boolean;
  onApprove: (title: string, outline: FanficOutline, researchNotes: string | null) => void;
  onReplan: () => void;
  onEditRequest: () => void;
}) {
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const [draft, setDraft] = useState<FanficOutline>(outline);
  const [notes, setNotes] = useState(research?.notes ?? "");

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-3 pb-8">
      <header className="px-1 pt-1">
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--muted-foreground)]">Outline</p>
        <h2 className="mt-0.5 text-xl font-bold text-[var(--foreground)]">Here's the plan</h2>
        <p className="mt-0.5 text-sm text-[var(--muted-foreground)]">
          Change anything you like. Chapters follow these beats, so this is the place to steer.
        </p>
        {helperNote}
      </header>

      <FanficSection title="Title & summary">
        <OutlineTitleFields
          title={titleDraft ?? title}
          onTitleChange={setTitleDraft}
          draft={draft}
          onChange={setDraft}
        />
      </FanficSection>

      {research && <ResearchNotesEditor research={research} notes={notes} onChange={setNotes} />}

      {voicesPanel}

      <OutlineChapterFields draft={draft} onChange={setDraft} />

      <div className="sticky bottom-0 -mx-1 flex flex-wrap items-center justify-end gap-2 bg-gradient-to-t from-[var(--background)] via-[var(--background)]/95 to-transparent px-1 pb-1 pt-4">
        <FanficButton onClick={onEditRequest} disabled={saving}>
          <ArrowLeft size="0.9rem" aria-hidden="true" />
          Edit request
        </FanficButton>
        <FanficButton onClick={onReplan} disabled={saving}>
          <RefreshCw size="0.9rem" aria-hidden="true" />
          Re-plan
        </FanficButton>
        <FanficButton
          tone="primary"
          onClick={() => onApprove(titleDraft ?? title, draft, research ? notes : null)}
          disabled={saving}
          className="min-h-11 px-5"
        >
          {saving ? (
            <Loader2 size="1rem" className="animate-spin" aria-hidden="true" />
          ) : (
            <PenLine size="1rem" aria-hidden="true" />
          )}
          Start writing
        </FanficButton>
      </div>
    </div>
  );
}

/** One planning phase; keyed by phase, so its clock starts again when the phase changes. */
function PlanningStatus({ title, detail, onCancel }: { title: string; detail: string; onCancel: () => void }) {
  const [startedAt] = useState(() => Date.now());
  return (
    <div className="flex flex-col items-center gap-3">
      <div role="status" aria-live="polite" className="flex flex-col items-center gap-3">
        <Loader2 size="1.75rem" className="animate-spin text-[var(--primary)]" aria-hidden="true" />
        <p className="text-base font-semibold text-[var(--foreground)]">{title}</p>
        <p className="text-sm text-[var(--muted-foreground)]">{detail}</p>
      </div>
      <FanficWaitNote startedAt={startedAt} stopLabel="Cancel" />
      <FanficButton onClick={onCancel} className="mt-2">
        Cancel
      </FanficButton>
    </div>
  );
}
