import { Activity, BookOpen, Bug, Compass, ExternalLink, Mail, Map as MapIcon, Rocket, Terminal } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { toast } from "sonner";

import { APP_VERSION } from "../../engine/contracts/constants/defaults";
import { openExternalUrl } from "../../shared/api/external-link-api";
import { SUPPORT_LINKS } from "../../shared/config/support-links";
import { DISCOVERY_APP_EVENT, type DiscoveryAppEventDetail } from "../../shared/lib/discovery-navigation";
import { listSlashCommandHelp } from "../../shared/lib/slash-commands";
import { openBugReport } from "../../shared/lib/support-report";
import { useChatStore } from "../../shared/stores/chat.store";
import { useSetupJourneyStore } from "../../shared/stores/setup-journey.store";
import { useUIStore } from "../../shared/stores/ui.store";
import { CREDIT_LINKS } from "./credits-links";

function emitDiscoveryEvent(detail: DiscoveryAppEventDetail) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<DiscoveryAppEventDetail>(DISCOVERY_APP_EVENT, { detail }));
}

interface HelpActionCardProps {
  icon: ReactNode;
  title: string;
  description: string;
  onClick: () => void;
}

function HelpActionCard({ icon, title, description, onClick }: HelpActionCardProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-start gap-3 rounded-xl border border-[var(--border)] bg-[var(--card)]/70 p-3 text-left transition-colors hover:border-[var(--primary)]/45 hover:bg-[var(--accent)]/40 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--ring)]"
    >
      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--primary)]/12 text-[var(--primary)]">
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold text-[var(--foreground)]">{title}</div>
        <p className="mt-0.5 text-xs leading-relaxed text-[var(--muted-foreground)]">{description}</p>
      </div>
    </button>
  );
}

export function HelpHub() {
  const closeRightPanel = useUIStore((s) => s.closeRightPanel);
  const openRightPanel = useUIStore((s) => s.openRightPanel);
  const closeAllDetails = useUIStore((s) => s.closeAllDetails);
  const setSettingsTab = useUIStore((s) => s.setSettingsTab);
  const setPendingSettingsDestination = useUIStore((s) => s.setPendingSettingsDestination);
  const setOnboardingTourOpen = useUIStore((s) => s.setOnboardingTourOpen);
  const openModal = useUIStore((s) => s.openModal);
  const setActiveChatId = useChatStore((s) => s.setActiveChatId);

  const slashCommands = useMemo(() => listSlashCommandHelp(), []);
  const aboutLinks = useMemo(
    () =>
      CREDIT_LINKS.filter((link) => link.label === "Source" || link.label === "License" || link.label === "Notices"),
    [],
  );
  const upstreamLink = useMemo(() => CREDIT_LINKS.find((link) => link.label === "Marinara Engine"), []);

  const handleGetStarted = () => {
    closeRightPanel();
    closeAllDetails();
    setActiveChatId(null);
    useSetupJourneyStore.getState().resume();
    emitDiscoveryEvent({ type: "go-home" });
  };

  const handleFindFeature = () => {
    closeRightPanel();
    emitDiscoveryEvent({ type: "open-discover" });
  };

  const handleHealthDiagnostics = () => {
    openRightPanel("settings");
    setSettingsTab("health");
    setPendingSettingsDestination("health-diagnostics");
  };

  const handleReportBug = () => {
    void openBugReport({
      source: "help-hub",
      reportText: "Bug report started from Help. Add what happened below.",
    }).catch(() => {
      toast.error("Couldn't open the bug report. Allow pop-ups and try again.");
    });
  };

  const handleShowTour = () => {
    closeRightPanel();
    setOnboardingTourOpen(true);
  };

  const handleOpenDocs = () => {
    if (!SUPPORT_LINKS.docsUrl) return;
    void openExternalUrl(SUPPORT_LINKS.docsUrl).catch(() => {
      toast.error("Couldn't open the documentation. Allow pop-ups and try again.");
    });
  };

  const handleOpenSupport = () => {
    if (!SUPPORT_LINKS.supportContact) return;
    void openExternalUrl(SUPPORT_LINKS.supportContact).catch(() => {
      toast.error("Couldn't open the support contact. Allow pop-ups and try again.");
    });
  };

  return (
    <div data-component="HelpHub" className="space-y-5 p-3">
      <section aria-label="Quick help actions" className="space-y-2">
        <HelpActionCard
          icon={<Rocket size="0.95rem" aria-hidden />}
          title="Get started"
          description="Return to Home to choose a mode or pick up your setup checklist."
          onClick={handleGetStarted}
        />

        <HelpActionCard
          icon={<Compass size="0.95rem" aria-hidden />}
          title="Find a feature"
          description="Search De-Koi by what you want to do and jump straight to it."
          onClick={handleFindFeature}
        />

        <HelpActionCard
          icon={<Activity size="0.95rem" aria-hidden />}
          title="Health diagnostics"
          description="Check connections, storage status, and copyable diagnostics."
          onClick={handleHealthDiagnostics}
        />

        <HelpActionCard
          icon={<Bug size="0.95rem" aria-hidden />}
          title="Report a bug"
          description="Copy an environment summary and open the issue tracker."
          onClick={handleReportBug}
        />

        <HelpActionCard
          icon={<MapIcon size="0.95rem" aria-hidden />}
          title="Show me around"
          description="Take a quick optional tour of the workspace layout."
          onClick={handleShowTour}
        />

        {SUPPORT_LINKS.docsUrl && (
          <HelpActionCard
            icon={<BookOpen size="0.95rem" aria-hidden />}
            title="FAQ and docs"
            description="Browse guides, troubleshooting tips, and setup notes."
            onClick={handleOpenDocs}
          />
        )}

        {SUPPORT_LINKS.supportContact && (
          <HelpActionCard
            icon={<Mail size="0.95rem" aria-hidden />}
            title="Contact support"
            description="Reach out directly if you are stuck."
            onClick={handleOpenSupport}
          />
        )}
      </section>

      <section aria-labelledby="help-commands-heading" className="space-y-2">
        <div className="flex items-center gap-1.5 px-1">
          <Terminal size="0.875rem" className="text-[var(--primary)]" aria-hidden />
          <h3
            id="help-commands-heading"
            className="text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]"
          >
            Chat commands
          </h3>
        </div>
        <dl className="divide-y divide-[var(--border)]/60 rounded-xl border border-[var(--border)] bg-[var(--card)]/60">
          {slashCommands.map((command) => (
            <div key={command.usage} className="px-3 py-2">
              <dt className="font-mono text-xs font-semibold text-[var(--foreground)]">{command.usage}</dt>
              <dd className="mt-0.5 text-xs leading-relaxed text-[var(--muted-foreground)]">{command.description}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section
        aria-labelledby="help-about-heading"
        className="space-y-2.5 rounded-xl border border-[var(--border)] bg-[var(--card)]/60 p-3"
      >
        <h3 id="help-about-heading" className="text-sm font-semibold text-[var(--foreground)]">
          About De-Koi {APP_VERSION}
        </h3>
        <p className="text-xs leading-relaxed text-[var(--muted-foreground)]">
          De-Koi is built on{" "}
          <a
            href={upstreamLink?.url ?? "https://github.com/Pasta-Devs/Marinara-Engine"}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-[var(--primary)] underline-offset-2 hover:underline"
          >
            Marinara Engine
          </a>{" "}
          and released as free software under AGPL-3.0-or-later.
        </p>

        <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs">
          {aboutLinks.map((link) => (
            <a
              key={link.label}
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/60 px-2.5 py-1 font-medium text-[var(--foreground)] transition-colors hover:border-[var(--primary)]/40 hover:text-[var(--primary)]"
            >
              <span>{link.label}</span>
              <ExternalLink size="0.7rem" aria-hidden />
            </a>
          ))}
          <button
            type="button"
            onClick={() => openModal("credits")}
            className="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--secondary)]/60 px-2.5 py-1 font-medium text-[var(--foreground)] transition-colors hover:border-[var(--primary)]/40 hover:text-[var(--primary)]"
          >
            Credits
          </button>
        </div>
      </section>
    </div>
  );
}
