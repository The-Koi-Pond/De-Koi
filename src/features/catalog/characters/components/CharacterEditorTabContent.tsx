import type {
  CharacterBehavioralInterpretation,
  CharacterData,
  CharacterMemoryPersistence,
} from "../../../../engine/contracts/types/character";
import { HelpTooltip } from "../../../../shared/components/ui/HelpTooltip";
import {
  isDefaultImageGenerationConnection,
  type ImageGenerationConnectionOption,
} from "../../../../shared/types/image-generation";
import type { SaveEnhancedOpeningAlternateInput } from "../lib/enhanced-opening-generation";
import { CharacterAdvancedTab } from "./CharacterAdvancedTab";
import { CharacterBehaviorTab } from "./CharacterBehaviorTab";
import { CharacterColorsTab } from "./CharacterColorsTab";
import { CharacterDescriptionTab } from "./CharacterDescriptionTab";
import { CharacterDialogueTab } from "./CharacterDialogueTab";
import type { CharacterEditorTabId } from "./CharacterEditorTabRail";
import { CharacterGalleryTab } from "./CharacterGalleryTab";
import { CharacterLorebookTab } from "./CharacterLorebookTab";
import { CharacterMemoriesTab } from "./CharacterMemoriesTab";
import { CharacterMetadataTab } from "./CharacterMetadataTab";
import { CharacterSpritesTab } from "./CharacterSpritesTab";
import { CharacterStatsTab } from "./CharacterStatsTab";
import { CharacterTextareaTab } from "./CharacterTextareaTab";

interface CharacterEditorTabContentProps {
  activeTab: CharacterEditorTabId;
  characterId: string | null;
  formData: CharacterData;
  characterComment: string;
  avatarPreview: string | null;
  newTag: string;
  setNewTag: (value: string) => void;
  imageConnections: ImageGenerationConnectionOption[];
  memoryPersistence: CharacterMemoryPersistence;
  onMemoryPersistenceChange: (value: CharacterMemoryPersistence) => void;
  behavioralInterpretation?: CharacterBehavioralInterpretation;
  onBehavioralInterpretationChange: (profile: CharacterBehavioralInterpretation) => void;
  updateField: <K extends keyof CharacterData>(key: K, value: CharacterData[K]) => void;
  updateExtension: (key: string, value: unknown) => void;
  onSaveEnhancedOpeningAlternate: (input: SaveEnhancedOpeningAlternateInput) => Promise<void>;
}

function readExtensionText(extensions: CharacterData["extensions"], key: string): string {
  const value = extensions[key];
  return typeof value === "string" ? value : "";
}

export function CharacterEditorTabContent({
  activeTab,
  characterId,
  formData,
  characterComment,
  avatarPreview,
  newTag,
  setNewTag,
  imageConnections,
  memoryPersistence,
  onMemoryPersistenceChange,
  behavioralInterpretation,
  onBehavioralInterpretationChange,
  updateField,
  updateExtension,
  onSaveEnhancedOpeningAlternate,
}: CharacterEditorTabContentProps) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 md:p-6">
      <div className="mx-auto max-w-2xl">
        {activeTab === "metadata" && (
          <CharacterMetadataTab
            characterId={characterId}
            formData={formData}
            characterComment={characterComment}
            updateField={updateField}
            updateExtension={updateExtension}
            newTag={newTag}
            setNewTag={setNewTag}
            avatarPreview={avatarPreview}
            imageConnections={imageConnections}
          />
        )}

        {activeTab === "description" && (
          <CharacterDescriptionTab formData={formData} characterComment={characterComment} updateField={updateField} />
        )}

        {activeTab === "personality" && (
          <CharacterTextareaTab
            title="Personality"
            subtitle="Temperament, habits under pressure, contradictions, and social defaults."
            value={formData.personality}
            placeholder="Describe this character's personality, quirks, and demeanor…"
            rows={8}
            onChange={(value) => updateField("personality", value)}
            generationField="personality"
            formData={formData}
            characterComment={characterComment}
          />
        )}

        {activeTab === "backstory" && (
          <CharacterTextareaTab
            title="Backstory"
            subtitle="History, origins, and formative events that shaped who this character is."
            value={formData.extensions.backstory}
            placeholder="Write the character's background and key life events…"
            rows={10}
            onChange={(value) => updateExtension("backstory", value)}
            generationField="backstory"
            formData={formData}
            characterComment={characterComment}
          />
        )}

        {activeTab === "appearance" && (
          <div className="space-y-6">
            <CharacterTextareaTab
              title="Appearance"
              subtitle="Physical features, posture, clothing style, and visual details used in scenes and image prompts."
              value={formData.extensions.appearance}
              placeholder="Describe build, hair, eyes, clothing, and distinguishing features…"
              rows={8}
              onChange={(value) => updateExtension("appearance", value)}
              generationField="appearance"
              formData={formData}
              characterComment={characterComment}
            />

            <section className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--card)]/55 p-4">
              <div>
                <h3 className="text-sm font-semibold text-[var(--foreground)]">Selfie Image Overrides</h3>
                <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
                  Optional tags and image connection used when this character sends selfies in conversation mode.
                </p>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--muted-foreground)]">
                    Selfie look tags
                    <HelpTooltip text="Short visual cues (hair, eyes, markings, build) kept consistent in generated selfies." />
                  </span>
                  <input
                    type="text"
                    value={readExtensionText(formData.extensions, "selfieLookTags")}
                    onChange={(event) => updateExtension("selfieLookTags", event.target.value)}
                    placeholder="silver hair, sharp green eyes, beauty mark"
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs outline-none transition-colors focus:border-[var(--primary)]/40"
                  />
                </label>

                <label className="space-y-1">
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--muted-foreground)]">
                    Selfie outfit tags
                    <HelpTooltip text="Default clothing or accessories used when the scene doesn't specify a different outfit." />
                  </span>
                  <input
                    type="text"
                    value={readExtensionText(formData.extensions, "selfieOutfitTags")}
                    onChange={(event) => updateExtension("selfieOutfitTags", event.target.value)}
                    placeholder="dark trench coat, turtleneck, brass key ring"
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs outline-none transition-colors focus:border-[var(--primary)]/40"
                  />
                </label>

                <label className="space-y-1">
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--muted-foreground)]">
                    Selfie headwear tags
                    <HelpTooltip text="Hats, masks, glasses, horns, or hair accessories to preserve in selfies." />
                  </span>
                  <input
                    type="text"
                    value={readExtensionText(formData.extensions, "selfieHeadwearTags")}
                    onChange={(event) => updateExtension("selfieHeadwearTags", event.target.value)}
                    placeholder="wire-rim glasses, black beret"
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs outline-none transition-colors focus:border-[var(--primary)]/40"
                  />
                </label>

                <label className="space-y-1">
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--muted-foreground)]">
                    Selfie avoid tags
                    <HelpTooltip text="Details or artifacts to exclude from this character's generated selfies." />
                  </span>
                  <input
                    type="text"
                    value={readExtensionText(formData.extensions, "selfieAvoidTags")}
                    onChange={(event) => updateExtension("selfieAvoidTags", event.target.value)}
                    placeholder="extra limbs, wrong eye color, modern phone"
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs outline-none transition-colors focus:border-[var(--primary)]/40"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--muted-foreground)]">
                  Selfie connection
                  <HelpTooltip text="Override the default image generation connection for this character's selfies." />
                </span>
                <select
                  aria-label="Selfie connection"
                  value={readExtensionText(formData.extensions, "selfieImageConnectionId")}
                  onChange={(event) => updateExtension("selfieImageConnectionId", event.target.value)}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs text-[var(--foreground)] outline-none transition-colors focus:border-[var(--primary)]/40"
                >
                  <option value="">Default image connection</option>
                  {imageConnections.map((connection) => (
                    <option key={connection.id} value={connection.id}>
                      {connection.name}
                      {connection.model ? ` - ${connection.model}` : ""}
                      {isDefaultImageGenerationConnection(connection) ? " (Default)" : ""}
                    </option>
                  ))}
                </select>
              </label>
            </section>
          </div>
        )}

        {activeTab === "scenario" && (
          <CharacterTextareaTab
            title="Scenario"
            subtitle="Default setting, relationship context, or starting situation for interactions."
            value={formData.scenario}
            placeholder="Describe the setting and circumstances where chats with this character begin…"
            rows={8}
            onChange={(value) => updateField("scenario", value)}
            generationField="scenario"
            formData={formData}
            characterComment={characterComment}
          />
        )}

        {activeTab === "dialogue" && (
          <CharacterDialogueTab
            formData={formData}
            characterComment={characterComment}
            updateField={updateField}
            onSaveEnhancedOpeningAlternate={onSaveEnhancedOpeningAlternate}
          />
        )}

        {activeTab === "sprites" && characterId && (
          <CharacterSpritesTab
            characterId={characterId}
            defaultAppearance={formData.extensions.appearance || formData.description}
            defaultAvatarUrl={avatarPreview}
            imageConnections={imageConnections}
          />
        )}

        {activeTab === "gallery" && characterId && (
          <CharacterGalleryTab characterId={characterId} characterName={formData.name} />
        )}

        {activeTab === "colors" && (
          <CharacterColorsTab
            formData={formData}
            updateExtension={updateExtension}
            avatarUrl={avatarPreview}
            characterId={characterId}
          />
        )}

        {activeTab === "stats" && (
          <CharacterStatsTab
            formData={formData}
            characterComment={characterComment}
            updateExtension={updateExtension}
          />
        )}

        {activeTab === "memories" && characterId && (
          <CharacterMemoriesTab
            characterId={characterId}
            characterName={formData.name || "Character"}
            memoryPersistence={memoryPersistence}
            onMemoryPersistenceChange={onMemoryPersistenceChange}
          />
        )}

        {activeTab === "behavior" && (
          <CharacterBehaviorTab
            data={formData}
            profile={behavioralInterpretation}
            onChange={onBehavioralInterpretationChange}
          />
        )}

        {activeTab === "advanced" && (
          <CharacterAdvancedTab
            formData={formData}
            characterComment={characterComment}
            updateField={updateField}
            updateExtension={updateExtension}
          />
        )}

        {activeTab === "lorebook" && <CharacterLorebookTab characterId={characterId} formData={formData} />}
      </div>
    </div>
  );
}
