import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, ImageIcon, Loader2, Maximize2, Music2, Sparkles, Wand2 } from "lucide-react";

import type {
  CharacterData,
  CharacterMusicFavoriteSong,
  CharacterMusicProfile,
  CharacterPublicProfile,
} from "../../../../engine/contracts/types/character";
import { connectionCatalogApi } from "../../../../shared/api/connection-catalog-api";
import { galleryApi, imageGenerationApi } from "../../../../shared/api/image-generation-api";
import { llmApi } from "../../../../shared/api/llm-api";
import { AvatarCropWidget } from "../../../../shared/components/ui/avatar-crop";
import { ExpandedTextarea } from "../../../../shared/components/ui/ExpandedTextarea";
import { HelpTooltip } from "../../../../shared/components/ui/HelpTooltip";
import { TagInput } from "../../../../shared/components/ui/TagInput";
import { toUserMessage } from "../../../../shared/lib/error-message";
import { normalizeAvatarCropValue } from "../../../../shared/lib/utils";
import { useUIStore } from "../../../../shared/stores/ui.store";
import {
  isDefaultImageGenerationConnection,
  type ImageGenerationConnectionOption,
} from "../../../../shared/types/image-generation";
import {
  parseFavoriteSongsText,
  parseMusicTextList,
  readCharacterMusicProfile,
  serializeFavoriteSongsText,
  serializeMusicTextList,
} from "../lib/character-music-profile";
import {
  buildCharacterPublicProfileBannerPrompt,
  generateCharacterPublicProfileField,
  type CharacterPublicProfileSuggestionField,
} from "../lib/character-public-profile";
import { CharacterEditorSectionHeader } from "./CharacterEditorSectionHeader";
import { CharacterFieldGenerationButton } from "./CharacterFieldGenerationButton";
import { CharacterVersionHistoryPanel } from "./CharacterVersionHistoryPanel";

type PublicProfileGenField = CharacterPublicProfileSuggestionField | "bannerImage";

interface CharacterMetadataTabProps {
  characterId: string | null;
  formData: CharacterData;
  characterComment: string;
  updateField: <K extends keyof CharacterData>(key: K, value: CharacterData[K]) => void;
  updateExtension: (key: string, value: unknown) => void;
  newTag: string;
  setNewTag: (value: string) => void;
  avatarPreview: string | null;
  imageConnections: ImageGenerationConnectionOption[];
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function readPublicProfileObject(value: unknown): CharacterPublicProfile {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as CharacterPublicProfile;
}

function isFavoriteSongItem(value: unknown): value is CharacterMusicFavoriteSong {
  return Boolean(
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    typeof (value as { title?: unknown }).title === "string",
  );
}

function dedupeTagsCaseInsensitive(existing: readonly string[], incoming: readonly string[]): string[] {
  const seen = new Set(existing.map((tag) => tag.toLowerCase()));
  const next = [...existing];
  for (const rawTag of incoming) {
    const trimmed = rawTag.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    next.push(trimmed);
  }
  return next;
}

export function CharacterMetadataTab({
  characterId,
  formData,
  characterComment,
  updateField,
  updateExtension,
  newTag,
  setNewTag,
  avatarPreview,
  imageConnections,
}: CharacterMetadataTabProps) {
  const imageBackgroundWidth = useUIStore((state) => state.imageBackgroundWidth);
  const imageBackgroundHeight = useUIStore((state) => state.imageBackgroundHeight);

  const [expandedCreatorNotes, setExpandedCreatorNotes] = useState(false);
  const [generatingProfileFields, setGeneratingProfileFields] = useState<Record<PublicProfileGenField, boolean>>({
    displayName: false,
    handle: false,
    bio: false,
    bannerImage: false,
  });
  const [profileStatus, setProfileStatus] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  const abortControllersRef = useRef<Partial<Record<PublicProfileGenField, AbortController>>>({});
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const controllers = abortControllersRef.current;
    return () => {
      mountedRef.current = false;
      for (const controller of Object.values(controllers)) {
        controller?.abort();
      }
    };
  }, []);

  const savedPublicProfile = useMemo(
    () => readPublicProfileObject(formData.extensions.publicProfile),
    [formData.extensions.publicProfile],
  );
  const publicProfileRef = useRef<CharacterPublicProfile>(savedPublicProfile);
  const prevSavedPublicProfileRef = useRef<CharacterPublicProfile>(savedPublicProfile);
  if (prevSavedPublicProfileRef.current !== savedPublicProfile) {
    prevSavedPublicProfileRef.current = savedPublicProfile;
    publicProfileRef.current = savedPublicProfile;
  }

  const patchPublicProfile = (patch: Partial<CharacterPublicProfile>) => {
    const next: CharacterPublicProfile = {
      ...publicProfileRef.current,
      ...patch,
    };
    publicProfileRef.current = next;
    updateExtension("publicProfile", next);
  };

  const savedMusicProfile = useMemo(
    () => readCharacterMusicProfile(formData.extensions.musicProfile),
    [formData.extensions.musicProfile],
  );
  const musicProfileRef = useRef<CharacterMusicProfile>(savedMusicProfile);
  const prevSavedMusicProfileRef = useRef<CharacterMusicProfile>(savedMusicProfile);
  if (prevSavedMusicProfileRef.current !== savedMusicProfile) {
    prevSavedMusicProfileRef.current = savedMusicProfile;
    musicProfileRef.current = savedMusicProfile;
  }

  const patchMusicProfile = (patch: Partial<CharacterMusicProfile>) => {
    const next: CharacterMusicProfile = {
      publicListeningEnabled: musicProfileRef.current.publicListeningEnabled === true,
      favoriteGenres: musicProfileRef.current.favoriteGenres ?? [],
      favoriteArtists: musicProfileRef.current.favoriteArtists ?? [],
      favoriteSongs: musicProfileRef.current.favoriteSongs ?? [],
      vibeNotes: musicProfileRef.current.vibeNotes ?? "",
      ...patch,
    };
    musicProfileRef.current = next;
    updateExtension("musicProfile", next);
  };

  const serializedSongs = useMemo(
    () => serializeFavoriteSongsText(savedMusicProfile.favoriteSongs),
    [savedMusicProfile.favoriteSongs],
  );
  const serializedArtists = useMemo(
    () => serializeMusicTextList(savedMusicProfile.favoriteArtists),
    [savedMusicProfile.favoriteArtists],
  );
  const serializedGenres = useMemo(
    () => serializeMusicTextList(savedMusicProfile.favoriteGenres),
    [savedMusicProfile.favoriteGenres],
  );

  const [songsDraft, setSongsDraft] = useState(serializedSongs);
  const [artistsDraft, setArtistsDraft] = useState(serializedArtists);
  const [genresDraft, setGenresDraft] = useState(serializedGenres);

  useEffect(() => {
    setSongsDraft(serializedSongs);
  }, [serializedSongs]);

  useEffect(() => {
    setArtistsDraft(serializedArtists);
  }, [serializedArtists]);

  useEffect(() => {
    setGenresDraft(serializedGenres);
  }, [serializedGenres]);

  const defaultImageConnectionId = useMemo(
    () => imageConnections.find(isDefaultImageGenerationConnection)?.id ?? imageConnections[0]?.id ?? null,
    [imageConnections],
  );

  const setFieldGenerating = (field: PublicProfileGenField, active: boolean) => {
    setGeneratingProfileFields((current) => ({ ...current, [field]: active }));
  };

  const handleGeneratePublicProfileField = async (field: CharacterPublicProfileSuggestionField) => {
    abortControllersRef.current[field]?.abort();
    const controller = new AbortController();
    abortControllersRef.current[field] = controller;

    setFieldGenerating(field, true);
    setProfileError(null);
    setProfileStatus(null);

    try {
      const connectionId = await connectionCatalogApi.resolveDefaultTextConnectionId();
      if (controller.signal.aborted || !mountedRef.current) return;

      const generated = await generateCharacterPublicProfileField({
        field,
        data: formData,
        comment: characterComment,
        connectionId,
        llm: llmApi,
        signal: controller.signal,
      });

      if (controller.signal.aborted || !mountedRef.current) return;
      patchPublicProfile({ [field]: generated });
      setProfileStatus(
        field === "displayName"
          ? "Generated display name."
          : field === "handle"
            ? "Generated handle."
            : "Generated bio.",
      );
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error) || !mountedRef.current) return;
      setProfileError(toUserMessage(error, { fallback: "Couldn't generate public profile field. Try again." }));
    } finally {
      if (abortControllersRef.current[field] === controller) {
        delete abortControllersRef.current[field];
        if (mountedRef.current) setFieldGenerating(field, false);
      }
    }
  };

  const handleGenerateBanner = async () => {
    if (!defaultImageConnectionId) {
      setProfileError("Configure an image generation connection first to generate a banner.");
      return;
    }

    abortControllersRef.current.bannerImage?.abort();
    const controller = new AbortController();
    abortControllersRef.current.bannerImage = controller;

    setFieldGenerating("bannerImage", true);
    setProfileError(null);
    setProfileStatus(null);

    try {
      const prompt = buildCharacterPublicProfileBannerPrompt({ data: formData, comment: characterComment });
      const result = await imageGenerationApi.generate({
        connectionId: defaultImageConnectionId,
        prompt,
        width: imageBackgroundWidth,
        height: imageBackgroundHeight,
      });
      if (controller.signal.aborted || !mountedRef.current) return;

      const rawImage = typeof result?.image === "string" ? result.image.trim() : "";
      if (!rawImage) {
        throw new Error("Image provider did not return a banner image.");
      }

      let bannerUrl = rawImage;
      if (rawImage.startsWith("data:image/") && characterId) {
        const safeName = formData.name.trim() || "character";
        const uploaded = await galleryApi.uploadCharacterDataUrl<{ url?: string; filePath?: string }>(
          characterId,
          rawImage,
          { filename: `${safeName}-public-profile-banner.png` },
        );
        if (controller.signal.aborted || !mountedRef.current) return;
        bannerUrl = uploaded?.url?.trim() || uploaded?.filePath?.trim() || rawImage;
      }

      patchPublicProfile({ bannerImage: bannerUrl });
      setProfileStatus("Generated profile banner.");
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error) || !mountedRef.current) return;
      setProfileError(toUserMessage(error, { fallback: "Couldn't generate profile banner. Try again." }));
    } finally {
      if (abortControllersRef.current.bannerImage === controller) {
        delete abortControllersRef.current.bannerImage;
        if (mountedRef.current) setFieldGenerating("bannerImage", false);
      }
    }
  };

  const talkativeness =
    typeof formData.extensions.talkativeness === "number" && Number.isFinite(formData.extensions.talkativeness)
      ? Math.max(0, Math.min(1, formData.extensions.talkativeness))
      : 0.5;

  const avatarCrop = useMemo(
    () => normalizeAvatarCropValue(formData.extensions.avatarCrop),
    [formData.extensions.avatarCrop],
  );

  return (
    <div className="space-y-6">
      <CharacterEditorSectionHeader
        title="Metadata"
        subtitle="Identity, tags, version history, public profile, music taste, and creator notes."
      />

      {avatarPreview && (
        <AvatarCropWidget
          src={avatarPreview}
          alt={formData.name || "Character avatar"}
          crop={avatarCrop}
          onChange={(next) => updateExtension("avatarCrop", next)}
        />
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="space-y-1.5 sm:col-span-2">
          <span className="block text-xs font-medium text-[var(--muted-foreground)]">Name</span>
          <input
            type="text"
            value={formData.name}
            onChange={(event) => updateField("name", event.target.value)}
            placeholder="Character name"
            className="w-full rounded-xl border border-[var(--border)] bg-[var(--secondary)] px-3 py-2 text-sm outline-none transition-colors focus:border-[var(--primary)]/40 focus:ring-1 focus:ring-[var(--primary)]/20"
          />
        </label>

        <label className="space-y-1.5">
          <span className="block text-xs font-medium text-[var(--muted-foreground)]">Creator</span>
          <input
            type="text"
            value={formData.creator}
            onChange={(event) => updateField("creator", event.target.value)}
            placeholder="Author or creator name"
            className="w-full rounded-xl border border-[var(--border)] bg-[var(--secondary)] px-3 py-2 text-xs outline-none transition-colors focus:border-[var(--primary)]/40 focus:ring-1 focus:ring-[var(--primary)]/20"
          />
        </label>

        <label className="space-y-1.5">
          <span className="block text-xs font-medium text-[var(--muted-foreground)]">Version</span>
          <input
            type="text"
            value={formData.character_version}
            onChange={(event) => updateField("character_version", event.target.value)}
            placeholder="1.0"
            className="w-full rounded-xl border border-[var(--border)] bg-[var(--secondary)] px-3 py-2 text-xs outline-none transition-colors focus:border-[var(--primary)]/40 focus:ring-1 focus:ring-[var(--primary)]/20"
          />
        </label>
      </div>

      <CharacterVersionHistoryPanel
        characterId={characterId}
        currentData={formData}
        currentComment={characterComment}
        currentAvatarPath={avatarPreview}
      />

      <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--card)]/60 p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--foreground)]">
            Talkativeness
            <HelpTooltip text="Controls how often this character speaks up in group chats (0 = quiet, 1 = very talkative)." />
          </span>
          <span className="font-mono text-xs text-[var(--muted-foreground)] tabular-nums">
            {talkativeness.toFixed(2)}
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={talkativeness}
          onChange={(event) => updateExtension("talkativeness", Number.parseFloat(event.target.value))}
          aria-label="Talkativeness"
          className="w-full accent-[var(--primary)]"
        />
      </div>

      <TagInput
        label="Tags"
        help={<HelpTooltip text="Tags organize and filter characters in your library and sidebar." />}
        tags={formData.tags}
        inputValue={newTag}
        onInputChange={setNewTag}
        onTagsChange={(tags) => updateField("tags", tags)}
        inputAriaLabel="Add character tag"
        toolbar={
          <CharacterFieldGenerationButton
            field="tags"
            data={formData}
            comment={characterComment}
            mode="direct"
            onApply={(value) => {
              if (!Array.isArray(value)) return;
              const stringTags = value.filter((item): item is string => typeof item === "string");
              if (stringTags.length > 0) {
                updateField("tags", dedupeTagsCaseInsensitive(formData.tags, stringTags));
              }
            }}
          />
        }
      />

      {/* Public Profile */}
      <section className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--card)]/55 p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-semibold">
              <Sparkles size="0.875rem" className="text-[var(--primary)]" aria-hidden="true" />
              Public Profile
            </h3>
            <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
              In-character profile shown on profile cards and conversation popovers.
            </p>
          </div>
        </div>

        {profileStatus && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300"
          >
            <CheckCircle2 size="0.875rem" className="shrink-0" aria-hidden="true" />
            <span>{profileStatus}</span>
          </div>
        )}

        {profileError && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300"
          >
            <AlertCircle size="0.875rem" className="shrink-0" aria-hidden="true" />
            <span>{profileError}</span>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="public-profile-display-name"
                className="text-xs font-medium text-[var(--muted-foreground)]"
              >
                Display Name
              </label>
              <button
                type="button"
                aria-label="Generate display name"
                title="Generate display name"
                disabled={generatingProfileFields.displayName}
                onClick={() => void handleGeneratePublicProfileField("displayName")}
                className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--primary)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {generatingProfileFields.displayName ? (
                  <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
                ) : (
                  <Wand2 size="0.75rem" aria-hidden="true" />
                )}
              </button>
            </div>
            <input
              id="public-profile-display-name"
              type="text"
              value={savedPublicProfile.displayName ?? ""}
              onChange={(event) => patchPublicProfile({ displayName: event.target.value })}
              placeholder={formData.name || "Display name"}
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs outline-none transition-colors focus:border-[var(--primary)]/40"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="public-profile-handle" className="text-xs font-medium text-[var(--muted-foreground)]">
                Handle
              </label>
              <button
                type="button"
                aria-label="Generate handle"
                title="Generate handle"
                disabled={generatingProfileFields.handle}
                onClick={() => void handleGeneratePublicProfileField("handle")}
                className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--primary)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {generatingProfileFields.handle ? (
                  <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
                ) : (
                  <Wand2 size="0.75rem" aria-hidden="true" />
                )}
              </button>
            </div>
            <input
              id="public-profile-handle"
              type="text"
              value={savedPublicProfile.handle ?? ""}
              onChange={(event) => patchPublicProfile({ handle: event.target.value })}
              placeholder="@handle"
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs outline-none transition-colors focus:border-[var(--primary)]/40"
            />
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="public-profile-bio" className="text-xs font-medium text-[var(--muted-foreground)]">
              Bio
            </label>
            <button
              type="button"
              aria-label="Generate bio"
              title="Generate bio"
              disabled={generatingProfileFields.bio}
              onClick={() => void handleGeneratePublicProfileField("bio")}
              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--primary)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {generatingProfileFields.bio ? (
                <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
              ) : (
                <Wand2 size="0.75rem" aria-hidden="true" />
              )}
            </button>
          </div>
          <textarea
            id="public-profile-bio"
            rows={3}
            value={savedPublicProfile.bio ?? ""}
            onChange={(event) => patchPublicProfile({ bio: event.target.value })}
            placeholder="Short public bio written in the character's voice…"
            className="w-full resize-y rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-2 text-xs leading-relaxed outline-none transition-colors focus:border-[var(--primary)]/40"
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="public-profile-banner" className="text-xs font-medium text-[var(--muted-foreground)]">
              Banner Image URL
            </label>
            <button
              type="button"
              aria-label="Generate banner image"
              title={
                defaultImageConnectionId
                  ? "Generate banner image"
                  : "Add an image generation connection to generate a banner"
              }
              disabled={!defaultImageConnectionId || generatingProfileFields.bannerImage}
              onClick={() => void handleGenerateBanner()}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[0.6875rem] font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--primary)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {generatingProfileFields.bannerImage ? (
                <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
              ) : (
                <ImageIcon size="0.75rem" aria-hidden="true" />
              )}
              <span>Generate banner</span>
            </button>
          </div>
          <input
            id="public-profile-banner"
            type="text"
            value={savedPublicProfile.bannerImage ?? ""}
            onChange={(event) => patchPublicProfile({ bannerImage: event.target.value })}
            placeholder="https://... or generated gallery URL"
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs outline-none transition-colors focus:border-[var(--primary)]/40"
          />
          {savedPublicProfile.bannerImage && (
            <div className="h-24 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--secondary)]">
              <img
                src={savedPublicProfile.bannerImage}
                alt={`${formData.name || "Character"} profile banner preview`}
                className="h-full w-full object-cover"
              />
            </div>
          )}
        </div>
      </section>

      {/* Music Taste */}
      <section className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--card)]/55 p-4">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold">
            <Music2 size="0.875rem" className="text-[var(--primary)]" aria-hidden="true" />
            Music Taste
          </h3>
          <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
            Optional music preferences shown in public listening status and used by the music player.
          </p>
        </div>

        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/50 px-3 py-2.5">
          <div>
            <span className="block text-xs font-medium text-[var(--foreground)]">Show public listening status</span>
            <span className="block text-[0.6875rem] text-[var(--muted-foreground)]">
              Display a &ldquo;Listening to:&rdquo; line on this character&apos;s public profile.
            </span>
          </div>
          <input
            type="checkbox"
            checked={savedMusicProfile.publicListeningEnabled === true}
            onChange={(event) => patchMusicProfile({ publicListeningEnabled: event.target.checked })}
            className="h-4 w-4 shrink-0 accent-[var(--primary)]"
          />
        </label>

        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="music-favorite-songs" className="text-xs font-medium text-[var(--muted-foreground)]">
              Favorite Songs (one per line: Title - Artist | optional URL)
            </label>
            <CharacterFieldGenerationButton
              field="music_favorite_songs"
              data={formData}
              comment={characterComment}
              mode="direct"
              onApply={(value) => {
                if (!Array.isArray(value)) return;
                const songs = value.filter(isFavoriteSongItem);
                if (songs.length > 0) {
                  patchMusicProfile({ favoriteSongs: songs });
                }
              }}
            />
          </div>
          <textarea
            id="music-favorite-songs"
            rows={4}
            value={songsDraft}
            onChange={(event) => {
              const nextValue = event.target.value;
              setSongsDraft(nextValue);
              patchMusicProfile({ favoriteSongs: parseFavoriteSongsText(nextValue) });
            }}
            placeholder="Shadow Waltz - The Clockhands"
            className="w-full resize-y rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-2 text-xs leading-relaxed outline-none transition-colors focus:border-[var(--primary)]/40"
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="music-favorite-artists" className="text-xs font-medium text-[var(--muted-foreground)]">
                Favorite Artists
              </label>
              <CharacterFieldGenerationButton
                field="music_favorite_artists"
                data={formData}
                comment={characterComment}
                mode="direct"
                onApply={(value) => {
                  if (!Array.isArray(value)) return;
                  const artists = value.filter((item): item is string => typeof item === "string");
                  if (artists.length > 0) {
                    patchMusicProfile({ favoriteArtists: artists });
                  }
                }}
              />
            </div>
            <input
              id="music-favorite-artists"
              type="text"
              value={artistsDraft}
              onChange={(event) => {
                const nextValue = event.target.value;
                setArtistsDraft(nextValue);
                patchMusicProfile({ favoriteArtists: parseMusicTextList(nextValue) });
              }}
              placeholder="Portishead, Akira Yamaoka"
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs outline-none transition-colors focus:border-[var(--primary)]/40"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="music-favorite-genres" className="text-xs font-medium text-[var(--muted-foreground)]">
                Favorite Genres
              </label>
              <CharacterFieldGenerationButton
                field="music_favorite_genres"
                data={formData}
                comment={characterComment}
                mode="direct"
                onApply={(value) => {
                  if (!Array.isArray(value)) return;
                  const genres = value.filter((item): item is string => typeof item === "string");
                  if (genres.length > 0) {
                    patchMusicProfile({ favoriteGenres: genres });
                  }
                }}
              />
            </div>
            <input
              id="music-favorite-genres"
              type="text"
              value={genresDraft}
              onChange={(event) => {
                const nextValue = event.target.value;
                setGenresDraft(nextValue);
                patchMusicProfile({ favoriteGenres: parseMusicTextList(nextValue) });
              }}
              placeholder="trip-hop, ambient, darkwave"
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs outline-none transition-colors focus:border-[var(--primary)]/40"
            />
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="music-vibe-notes" className="text-xs font-medium text-[var(--muted-foreground)]">
              Vibe Notes
            </label>
            <CharacterFieldGenerationButton
              field="music_vibe_notes"
              data={formData}
              comment={characterComment}
              mode="direct"
              onApply={(value) => {
                if (typeof value === "string") {
                  patchMusicProfile({ vibeNotes: value });
                }
              }}
            />
          </div>
          <textarea
            id="music-vibe-notes"
            rows={3}
            value={savedMusicProfile.vibeNotes ?? ""}
            onChange={(event) => patchMusicProfile({ vibeNotes: event.target.value })}
            placeholder="How and when they listen to music, playlist habits, guilty pleasures…"
            className="w-full resize-y rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-2 text-xs leading-relaxed outline-none transition-colors focus:border-[var(--primary)]/40"
          />
        </div>
      </section>

      {/* Creator Notes */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="character-creator-notes" className="text-xs font-medium text-[var(--muted-foreground)]">
            Creator Notes
          </label>
          <div className="flex items-center gap-1">
            <CharacterFieldGenerationButton
              field="creator_notes"
              data={formData}
              comment={characterComment}
              onApply={(value) => {
                if (typeof value === "string") updateField("creator_notes", value);
              }}
            />
            <button
              type="button"
              onClick={() => setExpandedCreatorNotes(true)}
              className="rounded-lg p-1.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
              title="Expand editor"
              aria-label="Expand creator notes editor"
            >
              <Maximize2 size="0.8125rem" aria-hidden="true" />
            </button>
          </div>
        </div>
        <textarea
          id="character-creator-notes"
          rows={5}
          value={formData.creator_notes}
          onChange={(event) => updateField("creator_notes", event.target.value)}
          placeholder="Private notes about how to use this card (not sent to the AI)…"
          className="w-full resize-y rounded-xl border border-[var(--border)] bg-[var(--secondary)] p-3.5 text-xs leading-relaxed outline-none transition-colors placeholder:text-[var(--muted-foreground)]/40 focus:border-[var(--primary)]/40 focus:ring-1 focus:ring-[var(--primary)]/20"
        />
      </div>

      <ExpandedTextarea
        open={expandedCreatorNotes}
        onClose={() => setExpandedCreatorNotes(false)}
        title="Creator Notes"
        value={formData.creator_notes}
        onChange={(value) => updateField("creator_notes", value)}
        placeholder="Private notes about how to use this card (not sent to the AI)…"
      />
    </div>
  );
}
