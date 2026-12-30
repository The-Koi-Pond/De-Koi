const DATE_TAG_RE = /<\/?date(?:(?:\s*=|\s+)[^>]*)?>/gi;
const TIMESTAMP_TOKEN = "\\[(?:\\d{1,2}[:.]\\d{2}(?:\\s*[ap]m)?|\\d{1,2}\\.\\d{1,2}\\.\\d{2}(?:\\d{2})?)\\]";
const LINE_START_TIMESTAMP_RE = new RegExp(`^([ \\t]*(?:[-*][ \\t]+)?)(?:${TIMESTAMP_TOKEN}[ \\t]*)+`, "gim");
const SPEAKER_TIMESTAMP_RE = new RegExp(`^([ \\t]*[^:\\n]{1,80}:[ \\t]*)(?:${TIMESTAMP_TOKEN}[ \\t]*)+`, "gim");

export function stripConversationPromptTimestamps(content: string): string {
  return content
    .replace(DATE_TAG_RE, "")
    .replace(LINE_START_TIMESTAMP_RE, "$1")
    .replace(SPEAKER_TIMESTAMP_RE, "$1")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
