import type { GeneratedImageResult } from "../contracts/generated-image";

export interface SpotifyMusicGateway {
  isReady(): Promise<boolean>;
  findTrack<T = unknown>(input: { title: string; artist: string }): Promise<T>;
  playOnRepeat<T = unknown>(input: { track: unknown; volume?: number | null }): Promise<T>;
}

export interface MusicGateway {
  isEnabled?(): Promise<boolean>;
  status<T = unknown>(input?: Record<string, unknown>): Promise<T>;
  searchCandidates<T = unknown>(input: Record<string, unknown>): Promise<T>;
  play<T = unknown>(input: Record<string, unknown>): Promise<T>;
  pause<T = unknown>(input?: Record<string, unknown>): Promise<T>;
  stop<T = unknown>(input?: Record<string, unknown>): Promise<T>;
  setVolume<T = unknown>(input: { volume: number }): Promise<T>;
  freshPick<T = unknown>(input: Record<string, unknown>): Promise<T>;
  spotify?: SpotifyMusicGateway;
}

export interface CustomToolsGateway {
  execute<T = unknown>(input: { toolName: string; arguments: unknown }): Promise<T>;
}

export interface ImageGenerationGateway {
  generate(input: Record<string, unknown>): Promise<GeneratedImageResult>;
}

export interface DiscordGateway {
  mirrorMessage<T = unknown>(input: {
    webhookUrl: string;
    content: string;
    username?: string | null;
    avatarUrl?: string | null;
  }): Promise<T>;
}

export interface WebResearchGateway {
  search<T = unknown>(input: { chatId: string; grantId: string; query: string; maxResults?: number }): Promise<T>;
  readPage<T = unknown>(input: { chatId: string; grantId: string; query: string; url: string }): Promise<T>;
}

export interface LorebookCommandsGateway {
  vectorizeEntries<T = unknown>(lorebookId: string, entryIds: string[]): Promise<T>;
}

export interface VoiceNoteFile {
  url: string;
  filename: string;
  contentType: string;
}

export interface VoiceNoteGateway {
  available(): Promise<boolean>;
  create(input: {
    chatId: string;
    text: string;
    speaker?: string;
    characterId?: string | null;
  }): Promise<VoiceNoteFile>;
}

export interface IntegrationGateway {
  music?: MusicGateway;
  customTools: CustomToolsGateway;
  image: ImageGenerationGateway;
  discord?: DiscordGateway;
  webResearch?: WebResearchGateway;
  lorebooks?: LorebookCommandsGateway;
  voiceNotes?: VoiceNoteGateway;
}
