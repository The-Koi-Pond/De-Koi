import type { IntegrationGateway } from "../../engine/capabilities/integrations";
import {
  DISCORD_MIRROR_MODULE_ID,
  LEGACY_SPOTIFY_MINI_PLAYER_MODULE_ID,
  MUSIC_DJ_MINI_PLAYER_MODULE_ID,
} from "../../engine/contracts/constants/core-modules";
import { resolveTTSVoiceForSpeaker } from "../lib/tts-dialogue";
import { coreModulesApi } from "./core-modules-api";
import { customToolApi } from "./custom-tool-api";
import { imageGenerationApi } from "./image-generation-api";
import { lorebookCommandApi } from "./lorebook-command-api";
import { musicApi, spotifyMusicApi, type MusicCandidate } from "./music-api";
import { invokeTauri } from "./tauri-client";
import { ttsApi } from "./tts-api";
import { webResearchApi } from "./web-research-api";

async function discordMirrorModuleEnabled(): Promise<boolean> {
  try {
    const settings = await coreModulesApi.settings.get();
    return settings.enabled?.[DISCORD_MIRROR_MODULE_ID] === true;
  } catch (error) {
    console.warn("[integration-gateway] Failed to read Discord mirror module state", error);
    return false;
  }
}

export const integrationGateway: IntegrationGateway = {
  music: {
    isEnabled: async () => {
      try {
        const settings = await coreModulesApi.settings.get();
        const enabled = settings.enabled ?? {};
        if (typeof enabled[MUSIC_DJ_MINI_PLAYER_MODULE_ID] === "boolean") {
          return enabled[MUSIC_DJ_MINI_PLAYER_MODULE_ID];
        }
        return enabled[LEGACY_SPOTIFY_MINI_PLAYER_MODULE_ID] === true;
      } catch (error) {
        console.warn("[integration-gateway] Failed to read music module state", error);
        return false;
      }
    },
    status: (input) => musicApi.status(input),
    searchCandidates: (input) => musicApi.searchCandidates(input),
    play: (input) => musicApi.play(input),
    pause: (input) => musicApi.pause(input),
    stop: (input) => musicApi.stop(input),
    setVolume: (input) => musicApi.setVolume(input),
    freshPick: (input) => musicApi.freshPick(input),
    spotify: {
      isReady: async () => {
        try {
          const [settings, status] = await Promise.all([musicApi.settings(), spotifyMusicApi.status()]);
          return settings.source === "spotify" && status.connected === true;
        } catch (error) {
          console.warn("[integration-gateway] Failed to check Spotify readiness", error);
          return false;
        }
      },
      findTrack: async <T = unknown>({ title, artist }: { title: string; artist: string }): Promise<T> => {
        const response = await spotifyMusicApi.findTrack({ title, artist });
        const match = response?.track ?? response?.candidates?.[0];
        if (!match) {
          throw new Error(`Spotify didn't find '${title}' by ${artist}.`);
        }
        return match as T;
      },
      playOnRepeat: <T = unknown>({ track, volume }: { track: unknown; volume?: number | null }): Promise<T> =>
        spotifyMusicApi.play({
          track: track as MusicCandidate,
          ...(volume !== undefined ? { volume } : {}),
        }) as Promise<T>,
    },
  },

  customTools: {
    execute: (input) => customToolApi.execute(input),
  },

  image: {
    generate: (input) => imageGenerationApi.generate(input),
  },

  discord: {
    mirrorMessage: async <T = unknown>(input: {
      webhookUrl: string;
      content: string;
      username?: string | null;
      avatarUrl?: string | null;
    }): Promise<T> => {
      if (!(await discordMirrorModuleEnabled())) {
        return undefined as T;
      }
      return invokeTauri<T>("discord_webhook_send", { body: input });
    },
  },

  webResearch: {
    search: (input) => webResearchApi.search(input),
    readPage: (input) => webResearchApi.readPage(input),
  },

  lorebooks: {
    vectorizeEntries: (lorebookId, entryIds) =>
      lorebookCommandApi.vectorize(lorebookId, { entryIds, onlyMissing: true }),
  },

  voiceNotes: {
    available: async () => {
      try {
        const config = await ttsApi.config();
        return config.enabled === true;
      } catch {
        return false;
      }
    },
    create: async ({ chatId, text, speaker, characterId }) => {
      const config = await ttsApi.config();
      const voice = resolveTTSVoiceForSpeaker(config, speaker, characterId);
      return ttsApi.voiceNote({
        chatId,
        text,
        speaker,
        ...(voice ? { voice } : {}),
      });
    },
  },
};
