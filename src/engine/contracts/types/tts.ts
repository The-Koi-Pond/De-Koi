import { z } from "zod";

export type TTSSource = "openai" | "elevenlabs" | "pockettts";

export type TTSVoiceMode = "single" | "per-character";

export type TTSAudioFormat = "mp3" | "wav";

export interface TTSVoiceAssignment {
  characterId: string;
  characterName: string;
  voice: string;
  deliveryTag?: string;
}

export const ELEVENLABS_TTS_LANGUAGE_OPTIONS: ReadonlyArray<{ code: string; label: string }> = [
  { code: "", label: "Auto detect" },
  { code: "af", label: "Afrikaans" },
  { code: "ar", label: "Arabic" },
  { code: "hy", label: "Armenian" },
  { code: "as", label: "Assamese" },
  { code: "az", label: "Azerbaijani" },
  { code: "be", label: "Belarusian" },
  { code: "bn", label: "Bengali" },
  { code: "bs", label: "Bosnian" },
  { code: "bg", label: "Bulgarian" },
  { code: "ca", label: "Catalan" },
  { code: "ceb", label: "Cebuano" },
  { code: "ny", label: "Chichewa" },
  { code: "zh", label: "Chinese" },
  { code: "hr", label: "Croatian" },
  { code: "cs", label: "Czech" },
  { code: "da", label: "Danish" },
  { code: "nl", label: "Dutch" },
  { code: "en", label: "English" },
  { code: "et", label: "Estonian" },
  { code: "fil", label: "Filipino" },
  { code: "fi", label: "Finnish" },
  { code: "fr", label: "French" },
  { code: "gl", label: "Galician" },
  { code: "ka", label: "Georgian" },
  { code: "de", label: "German" },
  { code: "el", label: "Greek" },
  { code: "gu", label: "Gujarati" },
  { code: "ha", label: "Hausa" },
  { code: "he", label: "Hebrew" },
  { code: "hi", label: "Hindi" },
  { code: "hu", label: "Hungarian" },
  { code: "is", label: "Icelandic" },
  { code: "id", label: "Indonesian" },
  { code: "ga", label: "Irish" },
  { code: "it", label: "Italian" },
  { code: "ja", label: "Japanese" },
  { code: "jv", label: "Javanese" },
  { code: "kn", label: "Kannada" },
  { code: "kk", label: "Kazakh" },
  { code: "ky", label: "Kyrgyz" },
  { code: "ko", label: "Korean" },
  { code: "lv", label: "Latvian" },
  { code: "ln", label: "Lingala" },
  { code: "lt", label: "Lithuanian" },
  { code: "lb", label: "Luxembourgish" },
  { code: "mk", label: "Macedonian" },
  { code: "ms", label: "Malay" },
  { code: "ml", label: "Malayalam" },
  { code: "mr", label: "Marathi" },
  { code: "ne", label: "Nepali" },
  { code: "no", label: "Norwegian" },
  { code: "ps", label: "Pashto" },
  { code: "fa", label: "Persian" },
  { code: "pl", label: "Polish" },
  { code: "pt", label: "Portuguese" },
  { code: "pa", label: "Punjabi" },
  { code: "ro", label: "Romanian" },
  { code: "ru", label: "Russian" },
  { code: "sr", label: "Serbian" },
  { code: "sd", label: "Sindhi" },
  { code: "sk", label: "Slovak" },
  { code: "sl", label: "Slovenian" },
  { code: "so", label: "Somali" },
  { code: "es", label: "Spanish" },
  { code: "sw", label: "Swahili" },
  { code: "sv", label: "Swedish" },
  { code: "ta", label: "Tamil" },
  { code: "te", label: "Telugu" },
  { code: "th", label: "Thai" },
  { code: "tr", label: "Turkish" },
  { code: "uk", label: "Ukrainian" },
  { code: "ur", label: "Urdu" },
  { code: "vi", label: "Vietnamese" },
  { code: "cy", label: "Welsh" },
];

const ttsVoiceAssignmentSchema = z.object({
  characterId: z.string(),
  characterName: z.string(),
  voice: z.string(),
  deliveryTag: z.string().optional(),
});

export const ttsConfigSchema = z.object({
  enabled: z.boolean().default(false),
  source: z.enum(["openai", "elevenlabs", "pockettts"]).default("openai"),
  baseUrl: z.string().default("https://api.openai.com/v1"),
  voicesPath: z.string().default(""),
  apiKey: z.string().default(""),
  model: z.string().default("tts-1"),
  voice: z.string().default("alloy"),
  audioFormat: z.enum(["mp3", "wav"]).default("mp3"),
  narratorVoiceEnabled: z.boolean().default(false),
  narratorVoice: z.string().default(""),
  voiceMode: z.enum(["single", "per-character"]).default("single"),
  voiceAssignments: z.array(ttsVoiceAssignmentSchema).default([]),
  npcDefaultVoicesEnabled: z.boolean().default(false),
  npcDefaultMaleVoices: z.array(z.string()).default([]),
  npcDefaultFemaleVoices: z.array(z.string()).default([]),
  requestTimeoutMs: z.number().min(1_000).max(1_800_000).default(60_000),
  speed: z.number().min(0.25).max(4).default(1),
  elevenLabsStability: z.number().min(0).max(1).default(0.5),
  elevenLabsLanguageCode: z.string().default(""),
  autoplayRP: z.boolean().default(false),
  autoplayConvo: z.boolean().default(false),
  autoplayGame: z.boolean().default(false),
  autoplayStreaming: z.boolean().default(false),
  dialogueOnly: z.boolean().default(false),
  dialogueScope: z.enum(["all", "character"]).default("all"),
  dialogueCharacterName: z.string().default(""),
  fanficSoundEffects: z.boolean().default(false),
  speechInputProvider: z.boolean().default(false),
  voiceCallThinkingSounds: z.boolean().default(true),
  sttModel: z.string().default(""),
});

export type TTSConfig = z.infer<typeof ttsConfigSchema>;

export const TTS_API_KEY_MASK = "••••••";

export interface TTSVoicesResponse {
  voices: string[];
  voiceOptions?: Array<{
    id: string;
    name: string;
    description?: string | null;
    category?: string | null;
    labels?: Record<string, string | null | undefined> | null;
  }>;
  fromProvider?: boolean;
  providerError?: string;
  source?: TTSSource;
}
