import { useCallback, useEffect, useRef, useState } from "react";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import { useOnboardingFocusAndInert } from "./onboarding-focus-trap";
import {
  computeSpotlightStyle,
  computeTooltipStyle,
  measureTourTarget,
  rectsEqual,
  type TargetRect,
} from "./onboarding-positioning";
import { ONBOARDING_TUTORIAL_STEPS, type TourActionKey } from "./onboarding-steps";
import { TourCardContent } from "./TourCardContent";

interface OnboardingTutorialProps {
  onShellInertResync: () => void;
}

function OnboardingTutorialOverlay({ onShellInertResync }: OnboardingTutorialProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [trackedTarget, setTrackedTarget] = useState<{ target: string; rect: TargetRect | null } | null>(null);
  const [viewport, setViewport] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));

  const dialogRef = useRef<HTMLDivElement>(null);

  const setOnboardingTourOpen = useUIStore((s) => s.setOnboardingTourOpen);
  const setSidebarOpen = useUIStore((s) => s.setSidebarOpen);
  const openRightPanel = useUIStore((s) => s.openRightPanel);
  const setSettingsTab = useUIStore((s) => s.setSettingsTab);

  const currentStep = ONBOARDING_TUTORIAL_STEPS[stepIndex] ?? ONBOARDING_TUTORIAL_STEPS[0];
  const targetRect = currentStep.target && trackedTarget?.target === currentStep.target ? trackedTarget.rect : null;

  const handleClose = useCallback(() => {
    setOnboardingTourOpen(false);
  }, [setOnboardingTourOpen]);

  const handleNext = useCallback(() => {
    setStepIndex((prev) => Math.min(prev + 1, ONBOARDING_TUTORIAL_STEPS.length - 1));
  }, []);

  const handleAction = useCallback(
    (actionKey: TourActionKey) => {
      if (actionKey === "import") {
        openRightPanel("settings");
        setSettingsTab("import");
        setStepIndex(ONBOARDING_TUTORIAL_STEPS.length - 1);
      }
    },
    [openRightPanel, setSettingsTab],
  );

  useOnboardingFocusAndInert(dialogRef, handleClose, onShellInertResync);

  useEffect(() => {
    const handleResize = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  useEffect(() => {
    if (stepIndex !== 1) return;
    setSidebarOpen(true);
    return () => {
      setSidebarOpen(false);
    };
  }, [stepIndex, setSidebarOpen]);

  useEffect(() => {
    const target = currentStep.target;
    if (!target) return;

    let rafId = 0;
    let active = true;

    const track = () => {
      if (!active) return;
      const nextRect = measureTourTarget(target);
      setTrackedTarget((prev) =>
        prev && prev.target === target && rectsEqual(prev.rect, nextRect) ? prev : { target, rect: nextRect },
      );
      rafId = window.requestAnimationFrame(track);
    };

    rafId = window.requestAnimationFrame(track);

    return () => {
      active = false;
      window.cancelAnimationFrame(rafId);
    };
  }, [currentStep.target]);

  const isCentered = !currentStep.target || !targetRect;

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-label="Onboarding tutorial"
      aria-modal="true"
      tabIndex={-1}
      className="pointer-events-none fixed inset-0 z-[9999] outline-none"
    >
      {isCentered ? (
        <>
          <div className="pointer-events-auto fixed inset-0 bg-black/50 backdrop-blur-[1px]" aria-hidden="true" />
          <div className="pointer-events-auto fixed inset-0 flex items-center justify-center p-4">
            <div
              style={{ width: Math.min(380, viewport.width - 32) }}
              className="max-h-[calc(100vh-2rem)] overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--card)] p-5 text-[var(--foreground)] shadow-2xl"
            >
              <TourCardContent
                step={currentStep}
                stepIndex={stepIndex}
                totalSteps={ONBOARDING_TUTORIAL_STEPS.length}
                onClose={handleClose}
                onNext={handleNext}
                onAction={handleAction}
              />
            </div>
          </div>
        </>
      ) : (
        <>
          <div
            aria-hidden="true"
            style={computeSpotlightStyle(targetRect)}
            className="pointer-events-none fixed animate-pulse rounded-xl border-2 border-[var(--primary)] shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]"
          />
          <div
            style={computeTooltipStyle(targetRect, currentStep.side ?? "bottom", viewport.width, viewport.height)}
            className="pointer-events-auto rounded-xl border border-[var(--border)] bg-[var(--card)] p-5 text-[var(--foreground)] shadow-2xl"
          >
            <TourCardContent
              step={currentStep}
              stepIndex={stepIndex}
              totalSteps={ONBOARDING_TUTORIAL_STEPS.length}
              onClose={handleClose}
              onNext={handleNext}
              onAction={handleAction}
            />
          </div>
        </>
      )}
    </div>
  );
}

export function OnboardingTutorial({ onShellInertResync }: OnboardingTutorialProps) {
  const onboardingTourOpen = useUIStore((s) => s.onboardingTourOpen);
  if (!onboardingTourOpen) return null;
  return <OnboardingTutorialOverlay onShellInertResync={onShellInertResync} />;
}
