const STYLE_BLOCK_RE = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;

/**
 * Extracts all `<style>` blocks from a character card's creator notes,
 * returning the concatenated CSS and the remaining trimmed text.
 */
export function extractCreatorNotesCss(creatorNotes: string): { css: string; text: string } {
  if (!creatorNotes) {
    return { css: "", text: "" };
  }

  const cssBlocks: string[] = [];
  const remaining = creatorNotes.replace(STYLE_BLOCK_RE, (_match, inner: string) => {
    const trimmed = inner.trim();
    if (trimmed) {
      cssBlocks.push(trimmed);
    }
    return "";
  });

  return {
    css: cssBlocks.join("\n"),
    text: remaining.trim(),
  };
}
