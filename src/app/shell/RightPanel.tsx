import { Loader2, X } from "lucide-react";
import {
  lazy,
  Suspense,
  useCallback,
  useRef,
  type ComponentType,
  type KeyboardEvent as ReactKeyboardEvent,
  type LazyExoticComponent,
} from "react";

import {
  PEOPLE_PANELS,
  SHELL_ACCENT_STYLES,
  SHELL_PANEL_BY_DESTINATION,
} from "../../shared/components/shell-navigation";
import { useEscapeOverlay } from "../../shared/hooks/use-escape-overlay";
import { cn } from "../../shared/lib/utils";
import { useUIStore } from "../../shared/stores/ui.store";
import { ColumnCollapseButton } from "./ColumnCollapseButton";
import { preloadRightPanelPanel, RIGHT_PANEL_LOADERS } from "./right-panel-loaders";

type RightPanelKey = keyof typeof RIGHT_PANEL_LOADERS;

const PANEL_COMPONENTS: Record<RightPanelKey, LazyExoticComponent<ComponentType>> = {
  "bot-browser": lazy(() => RIGHT_PANEL_LOADERS["bot-browser"]()),
  characters: lazy(() => RIGHT_PANEL_LOADERS.characters()),
  lorebooks: lazy(() => RIGHT_PANEL_LOADERS.lorebooks()),
  presets: lazy(() => RIGHT_PANEL_LOADERS.presets()),
  connections: lazy(() => RIGHT_PANEL_LOADERS.connections()),
  agents: lazy(() => RIGHT_PANEL_LOADERS.agents()),
  personas: lazy(() => RIGHT_PANEL_LOADERS.personas()),
  gallery: lazy(() => RIGHT_PANEL_LOADERS.gallery()),
  settings: lazy(() => RIGHT_PANEL_LOADERS.settings()),
  help: lazy(() => RIGHT_PANEL_LOADERS.help()),
};

const EDITABLE_ELEMENT_SELECTOR = "input:not([type=checkbox]):not([type=radio]):not([type=button]), textarea, select";

function isEditableElement(element: Element | null): element is HTMLElement {
  if (!(element instanceof HTMLElement)) return false;
  return element.isContentEditable || element.matches(EDITABLE_ELEMENT_SELECTOR);
}

function isRightPanelKey(value: string): value is RightPanelKey {
  return Object.hasOwn(PANEL_COMPONENTS, value);
}

function isPeoplePanelKey(value: RightPanelKey): value is (typeof PEOPLE_PANELS)[number] {
  return (PEOPLE_PANELS as readonly string[]).includes(value);
}

export function RightPanel({ onCollapse }: { onCollapse?: () => void } = {}) {
  const rightPanel = useUIStore((s) => s.rightPanel);
  const rightPanelOpen = useUIStore((s) => s.rightPanelOpen);
  const openRightPanel = useUIStore((s) => s.openRightPanel);
  const closeRightPanel = useUIStore((s) => s.closeRightPanel);

  const panelRef = useRef<HTMLElement>(null);

  const handleEscape = useCallback(() => {
    const active = document.activeElement;
    if (isEditableElement(active)) {
      if (!panelRef.current?.contains(active)) return false;
      active.blur();
      return true;
    }
    closeRightPanel();
    return true;
  }, [closeRightPanel]);

  useEscapeOverlay(handleEscape, rightPanelOpen);

  const panelKey: RightPanelKey = isRightPanelKey(rightPanel) ? rightPanel : "settings";
  const panelMeta = SHELL_PANEL_BY_DESTINATION[panelKey];
  const title = panelMeta?.label ?? "Panel";
  const Icon = panelMeta?.icon;
  const accent = panelMeta ? SHELL_ACCENT_STYLES[panelMeta.accentRole] : SHELL_ACCENT_STYLES.primary;
  const ActivePanel = PANEL_COMPONENTS[panelKey];
  const showPeopleSwitch = isPeoplePanelKey(panelKey);

  const handlePeopleTabKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    current: (typeof PEOPLE_PANELS)[number],
  ) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const index = PEOPLE_PANELS.indexOf(current);
    const step = event.key === "ArrowRight" ? 1 : -1;
    const next = PEOPLE_PANELS[(index + step + PEOPLE_PANELS.length) % PEOPLE_PANELS.length]!;
    preloadRightPanelPanel(next);
    openRightPanel(next);
    document.getElementById(`people-panel-tab-${next}`)?.focus();
  };

  return (
    <section
      ref={panelRef}
      data-component="RightPanel"
      aria-label={title}
      className="mari-right-panel-content flex h-full flex-col"
    >
      <div
        className={cn(
          "mari-right-panel-header flex h-12 flex-shrink-0 items-center justify-between gap-2 bg-[var(--card)]/80 px-3 backdrop-blur-sm",
          onCollapse && "pl-0",
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2 self-stretch">
          {onCollapse && <ColumnCollapseButton onCollapse={onCollapse} />}
          {showPeopleSwitch ? (
            <div role="tablist" aria-label="Characters or personas" className="de-koi-people-switch min-w-0 flex-1">
              {PEOPLE_PANELS.map((option) => {
                const selected = panelKey === option;
                const optionLabel = SHELL_PANEL_BY_DESTINATION[option].label;
                return (
                  <button
                    key={option}
                    id={`people-panel-tab-${option}`}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    tabIndex={selected ? 0 : -1}
                    onPointerEnter={() => preloadRightPanelPanel(option)}
                    onClick={() => {
                      preloadRightPanelPanel(option);
                      openRightPanel(option);
                    }}
                    onKeyDown={(event) => handlePeopleTabKeyDown(event, option)}
                    className="de-koi-people-switch-tab px-3"
                  >
                    {optionLabel}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="flex min-w-0 items-center gap-2">
              {Icon && (
                <div className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-lg", accent.icon)}>
                  <Icon size="0.875rem" aria-hidden />
                </div>
              )}
              <h2 className="de-koi-display-title truncate text-sm font-semibold text-[var(--foreground)]">{title}</h2>
            </div>
          )}
        </div>
        {!onCollapse && (
          <button
            type="button"
            onClick={closeRightPanel}
            aria-label={`Close ${title}`}
            title={`Close ${title}`}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--muted-foreground)] transition-colors hover:bg-[var(--sidebar-accent)] hover:text-[var(--foreground)] active:scale-90"
          >
            <X size="1rem" aria-hidden />
          </button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Suspense
          fallback={
            <div className="flex h-full items-center justify-center">
              <div className="inline-flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-xs font-medium text-[var(--muted-foreground)] shadow-sm">
                <Loader2 size="0.875rem" className="animate-spin text-[var(--primary)]" aria-hidden />
                <span>Loading...</span>
              </div>
            </div>
          }
        >
          <ActivePanel />
        </Suspense>
      </div>
    </section>
  );
}
