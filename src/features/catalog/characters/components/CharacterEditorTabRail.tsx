import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  BookOpen,
  Brain,
  Camera,
  Eye,
  FileText,
  Heart,
  Image,
  Library,
  MapPin,
  MessageSquare,
  Palette,
  ShieldCheck,
  SlidersHorizontal,
  User,
  type LucideIcon,
} from "lucide-react";

import { cn } from "../../../../shared/lib/utils";

export type CharacterEditorTabId =
  | "metadata"
  | "description"
  | "personality"
  | "backstory"
  | "appearance"
  | "scenario"
  | "dialogue"
  | "sprites"
  | "gallery"
  | "colors"
  | "stats"
  | "memories"
  | "behavior"
  | "advanced"
  | "lorebook";

interface CharacterEditorTabConfig {
  id: CharacterEditorTabId;
  label: string;
  icon: LucideIcon;
}

const CHARACTER_EDITOR_TABS: readonly CharacterEditorTabConfig[] = [
  { id: "metadata", label: "Metadata", icon: User },
  { id: "description", label: "Description", icon: FileText },
  { id: "personality", label: "Personality", icon: Heart },
  { id: "backstory", label: "Backstory", icon: BookOpen },
  { id: "appearance", label: "Appearance", icon: Eye },
  { id: "scenario", label: "Scenario", icon: MapPin },
  { id: "dialogue", label: "Dialogue", icon: MessageSquare },
  { id: "sprites", label: "Sprites", icon: Image },
  { id: "gallery", label: "Gallery", icon: Camera },
  { id: "colors", label: "Colors", icon: Palette },
  { id: "stats", label: "Stats", icon: Activity },
  { id: "memories", label: "Memories", icon: Brain },
  { id: "behavior", label: "Behavior", icon: ShieldCheck },
  { id: "advanced", label: "Advanced", icon: SlidersHorizontal },
  { id: "lorebook", label: "Lorebook", icon: Library },
];

interface CharacterEditorTabRailProps {
  activeTab: CharacterEditorTabId;
  onTabChange: (tab: CharacterEditorTabId) => void;
}

export function CharacterEditorTabRail({ activeTab, onTabChange }: CharacterEditorTabRailProps) {
  const navRef = useRef<HTMLElement>(null);
  const activeButtonRef = useRef<HTMLButtonElement | null>(null);
  const [fadeLeft, setFadeLeft] = useState(false);
  const [fadeRight, setFadeRight] = useState(false);

  const updateScrollFades = useCallback(() => {
    const nav = navRef.current;
    if (!nav) return;
    const maxScrollLeft = nav.scrollWidth - nav.clientWidth;
    if (maxScrollLeft <= 2) {
      setFadeLeft(false);
      setFadeRight(false);
      return;
    }
    setFadeLeft(nav.scrollLeft > 2);
    setFadeRight(nav.scrollLeft < maxScrollLeft - 2);
  }, []);

  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    updateScrollFades();

    nav.addEventListener("scroll", updateScrollFades, { passive: true });
    window.addEventListener("resize", updateScrollFades);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver === "function") {
      observer = new ResizeObserver(updateScrollFades);
      observer.observe(nav);
    }

    return () => {
      nav.removeEventListener("scroll", updateScrollFades);
      window.removeEventListener("resize", updateScrollFades);
      observer?.disconnect();
    };
  }, [updateScrollFades]);

  useEffect(() => {
    const nav = navRef.current;
    const activeButton = activeButtonRef.current;
    if (!nav || !activeButton) return;
    if (nav.scrollWidth > nav.clientWidth + 2 && typeof activeButton.scrollIntoView === "function") {
      activeButton.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
    }
    updateScrollFades();
  }, [activeTab, updateScrollFades]);

  return (
    <div className="relative shrink-0 border-r border-[var(--border)] bg-[var(--card)]/40 w-48 @max-xl:w-full @max-xl:border-b @max-xl:border-r-0">
      <nav
        ref={navRef}
        aria-label="Character sections"
        className="flex h-full flex-col gap-1 overflow-y-auto p-3 @max-xl:h-auto @max-xl:flex-row @max-xl:flex-nowrap @max-xl:overflow-x-auto @max-xl:overflow-y-hidden @max-xl:px-3 @max-xl:py-2"
      >
        {CHARACTER_EDITOR_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              ref={active ? activeButtonRef : undefined}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => onTabChange(tab.id)}
              className={cn(
                "flex shrink-0 items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium whitespace-nowrap transition-colors",
                active
                  ? "bg-[var(--primary)]/15 text-[var(--primary)]"
                  : "text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
              )}
            >
              <Icon size="0.9375rem" aria-hidden="true" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {fadeLeft && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-0 hidden w-8 bg-gradient-to-r from-[var(--card)] to-transparent @max-xl:block"
        />
      )}
      {fadeRight && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 hidden w-8 bg-gradient-to-l from-[var(--card)] to-transparent @max-xl:block"
        />
      )}
    </div>
  );
}
