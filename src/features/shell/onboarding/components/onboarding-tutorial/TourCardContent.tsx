import { Fragment } from "react";
import { ArrowRightLeft, ChevronRight, X } from "lucide-react";
import type { OnboardingStep, TourActionKey } from "./onboarding-steps";

interface TourCardContentProps {
  step: OnboardingStep;
  stepIndex: number;
  totalSteps: number;
  onClose: () => void;
  onNext: () => void;
  onAction: (actionKey: TourActionKey) => void;
}

function renderBoldSegments(line: string) {
  const parts = line.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={index} className="font-semibold text-[var(--foreground)]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <Fragment key={index}>{part}</Fragment>;
  });
}

function renderFormattedBody(body: string) {
  const lines = body.split("\n");
  return lines.map((line, index) => (
    <Fragment key={index}>
      {index > 0 && <br />}
      {renderBoldSegments(line)}
    </Fragment>
  ));
}

export function TourCardContent({ step, stepIndex, totalSteps, onClose, onNext, onAction }: TourCardContentProps) {
  const isFirstStep = stepIndex === 0;
  const isLastStep = stepIndex === totalSteps - 1;

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-base font-semibold leading-snug text-[var(--foreground)]">{step.title}</h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close tutorial"
          title="Close tutorial"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"
        >
          <X size="1rem" aria-hidden="true" />
        </button>
      </div>

      <p className="text-sm leading-relaxed text-[var(--muted-foreground)]">{renderFormattedBody(step.body)}</p>

      {stepIndex > 0 && (
        <p className="rounded-lg border border-[var(--border)] bg-[var(--secondary)]/50 px-3 py-2 text-xs text-[var(--muted-foreground)]">
          Use Next to move through this tour. You don&apos;t need to click the highlighted controls.
        </p>
      )}

      {step.actionLabel && step.actionKey && (
        <button
          type="button"
          onClick={() => onAction(step.actionKey!)}
          className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[var(--primary)]/30 bg-[var(--primary)]/10 px-3 py-2 text-xs font-semibold text-[var(--primary)] transition-colors hover:bg-[var(--primary)]/15"
        >
          <ArrowRightLeft size="0.9rem" aria-hidden="true" />
          {step.actionLabel}
        </button>
      )}

      {stepIndex > 0 && (
        <div className="flex items-center justify-center gap-1.5" aria-hidden="true">
          {Array.from({ length: totalSteps - 1 }, (_, offset) => {
            const dotStep = offset + 1;
            const active = dotStep === stepIndex;
            return (
              <span
                key={dotStep}
                className={`h-1.5 rounded-full transition-all ${
                  active ? "w-4 bg-[var(--primary)]" : "w-1.5 bg-[var(--muted-foreground)]/30"
                }`}
              />
            );
          })}
        </div>
      )}

      <div className="flex items-center justify-between gap-2 pt-1">
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"
        >
          Exit tutorial
        </button>

        {isFirstStep ? (
          <button
            type="button"
            onClick={onNext}
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--primary)] px-3.5 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] transition-opacity hover:opacity-90"
          >
            Start tour
          </button>
        ) : isLastStep ? (
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--primary)] px-3.5 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] transition-opacity hover:opacity-90"
          >
            Get Started
          </button>
        ) : (
          <button
            type="button"
            onClick={onNext}
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--primary)] px-3.5 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] transition-opacity hover:opacity-90"
          >
            Next
            <ChevronRight size="0.9rem" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}
