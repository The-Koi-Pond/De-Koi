import { useState } from "react";
import {
  Activity,
  BookOpen,
  Camera,
  Eye,
  FileText,
  Heart,
  Image,
  Library,
  MapPin,
  Palette,
  type LucideIcon,
} from "lucide-react";
import { AvatarGenerationModal } from "../../../../../../shared/components/ui/AvatarGenerationModal";
import { ExportFormatDialog } from "../../../../../../shared/components/ui/ExportFormatDialog";
import { cn } from "../../../../../../shared/lib/utils";
import { LorebookAssignmentSection } from "../../../../lorebooks/assignment";
import { PersonaColorsTab } from "../PersonaColorsTab";
import { PersonaDescriptionTab } from "../PersonaDescriptionTab";
import { PersonaGalleryTab } from "../PersonaGalleryTab";
import { PersonaStatsTab } from "../PersonaStatsTab";
import { PersonaSpritesTab } from "../../sprites/PersonaSpritesTab";
import { PersonaEditorHeader } from "./PersonaEditorHeader";
import { PersonaTextareaTab } from "./PersonaTextareaTab";
import { usePersonaEditorController } from "./use-persona-editor-controller";

type PersonaTabId =
  | "description"
  | "personality"
  | "backstory"
  | "appearance"
  | "scenario"
  | "lorebook"
  | "sprites"
  | "gallery"
  | "colors"
  | "stats";

interface PersonaTabConfig {
  id: PersonaTabId;
  label: string;
  icon: LucideIcon;
}

const PERSONA_TABS: readonly PersonaTabConfig[] = [
  { id: "description", label: "Description", icon: FileText },
  { id: "personality", label: "Personality", icon: Heart },
  { id: "backstory", label: "Backstory", icon: BookOpen },
  { id: "appearance", label: "Appearance", icon: Eye },
  { id: "scenario", label: "Scenario", icon: MapPin },
  { id: "lorebook", label: "Lorebook", icon: Library },
  { id: "sprites", label: "Sprites", icon: Image },
  { id: "gallery", label: "Gallery", icon: Camera },
  { id: "colors", label: "Colors", icon: Palette },
  { id: "stats", label: "Stats", icon: Activity },
];

function PersonaEditorSkeleton() {
  return (
    <div className="flex h-full flex-col bg-[var(--background)]">
      <div className="flex items-center gap-3 border-b border-[var(--border)] px-6 py-4">
        <div className="shimmer h-9 w-9 rounded-xl" />
        <div className="shimmer h-12 w-12 rounded-full" />
        <div className="flex-1 space-y-2">
          <div className="shimmer h-5 w-48 rounded-lg" />
          <div className="shimmer h-3 w-32 rounded-md" />
        </div>
      </div>
      <div className="flex flex-1 gap-6 p-6">
        <div className="hidden w-48 space-y-2 lg:block">
          {Array.from({ length: 6 }).map((_, index) => (
            <div key={index} className="shimmer h-9 rounded-xl" />
          ))}
        </div>
        <div className="flex-1 space-y-4">
          <div className="shimmer h-6 w-40 rounded-lg" />
          <div className="shimmer h-64 rounded-xl" />
        </div>
      </div>
    </div>
  );
}

export function PersonaEditor() {
  const [activeTab, setActiveTab] = useState<PersonaTabId>("description");
  const {
    personaId,
    isLoading,
    formData,
    avatarPreview,
    dirty,
    saving,
    confirmClose,
    setConfirmClose,
    exportDialogOpen,
    setExportDialogOpen,
    avatarGenOpen,
    setAvatarGenOpen,
    imageConnections,
    imageGenerationAvailable,
    updateField,
    handleSave,
    handleAvatarUpload,
    handleGeneratedAvatar,
    handleExport,
    handleDelete,
    handleClose,
    handleDiscardAndClose,
    handleSaveAndClose,
  } = usePersonaEditorController();

  if (isLoading || !formData) {
    return <PersonaEditorSkeleton />;
  }

  return (
    <div className="@container flex h-full flex-col overflow-hidden bg-[var(--background)]">
      <PersonaEditorHeader
        formData={formData}
        avatarPreview={avatarPreview}
        dirty={dirty}
        saving={saving}
        confirmClose={confirmClose}
        imageGenerationAvailable={imageGenerationAvailable}
        onClose={handleClose}
        onKeepEditing={() => setConfirmClose(false)}
        onDiscardAndClose={handleDiscardAndClose}
        onSaveAndClose={() => void handleSaveAndClose()}
        onSave={() => void handleSave()}
        onOpenExport={() => setExportDialogOpen(true)}
        onDelete={() => void handleDelete()}
        onOpenAvatarGeneration={() => setAvatarGenOpen(true)}
        onAvatarFileSelected={handleAvatarUpload}
        onUpdateField={updateField}
      />

      <div className="flex min-h-0 flex-1 @max-5xl:flex-col">
        <nav
          aria-label="Persona editor sections"
          className="flex shrink-0 flex-col gap-1 overflow-y-auto border-r border-[var(--border)] bg-[var(--card)]/40 p-3 w-52 @max-5xl:w-full @max-5xl:flex-row @max-5xl:overflow-x-auto @max-5xl:overflow-y-hidden @max-5xl:border-b @max-5xl:border-r-0 @max-5xl:px-4 @max-5xl:py-2"
        >
          {PERSONA_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  "flex shrink-0 items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium transition-colors",
                  active
                    ? "bg-emerald-500/15 text-emerald-400"
                    : "text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
                )}
              >
                <Icon size="0.9375rem" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="min-h-0 flex-1 overflow-y-auto p-4 md:p-6">
          <div className="mx-auto max-w-3xl">
            {activeTab === "description" && (
              <PersonaDescriptionTab formData={formData} updateField={updateField} avatarPreview={avatarPreview} />
            )}

            {activeTab === "personality" && (
              <PersonaTextareaTab
                title="Personality"
                subtitle="Your persona's temperament, habits, values, and how they react to others."
                value={formData.personality}
                placeholder="Describe your persona's personality traits, quirks, and demeanor…"
                rows={8}
                onChange={(value) => updateField("personality", value)}
              />
            )}

            {activeTab === "backstory" && (
              <PersonaTextareaTab
                title="Backstory"
                subtitle="Your persona's history, background, and key events that shaped who they are."
                value={formData.backstory}
                placeholder="Write your persona's history and important life events…"
                rows={12}
                onChange={(value) => updateField("backstory", value)}
              />
            )}

            {activeTab === "appearance" && (
              <PersonaTextareaTab
                title="Appearance"
                subtitle="Physical description, clothing style, and distinguishing features."
                value={formData.appearance}
                placeholder="Describe your persona's build, hair, eyes, clothing, and notable features…"
                rows={8}
                onChange={(value) => updateField("appearance", value)}
              />
            )}

            {activeTab === "scenario" && (
              <PersonaTextareaTab
                title="Scenario"
                subtitle="Optional default context or situation tied to this persona."
                value={formData.scenario}
                placeholder="Describe any default setting or situation for this persona…"
                rows={8}
                onChange={(value) => updateField("scenario", value)}
              />
            )}

            {activeTab === "lorebook" && (
              <LorebookAssignmentSection
                ownerType="persona"
                ownerId={personaId}
                ownerName={formData.name || "this persona"}
              />
            )}

            {activeTab === "sprites" && personaId && (
              <PersonaSpritesTab
                personaId={personaId}
                defaultAppearance={formData.appearance || formData.description}
                defaultAvatarUrl={avatarPreview}
                imageConnections={imageConnections}
              />
            )}

            {activeTab === "gallery" && personaId && (
              <PersonaGalleryTab personaId={personaId} personaName={formData.name} />
            )}

            {activeTab === "colors" && (
              <PersonaColorsTab formData={formData} updateField={updateField} avatarUrl={avatarPreview} />
            )}

            {activeTab === "stats" && <PersonaStatsTab formData={formData} updateField={updateField} />}
          </div>
        </div>
      </div>

      <ExportFormatDialog
        open={exportDialogOpen}
        title="Export Persona"
        onClose={() => setExportDialogOpen(false)}
        onSelect={(format) => void handleExport(format)}
      />

      <AvatarGenerationModal
        open={avatarGenOpen}
        title="Generate Persona Avatar"
        entityName={formData.name}
        defaultAppearance={formData.appearance || formData.description || formData.personality}
        defaultAvatarUrl={avatarPreview}
        imageConnections={imageConnections}
        onClose={() => setAvatarGenOpen(false)}
        onUseAvatar={handleGeneratedAvatar}
      />
    </div>
  );
}
