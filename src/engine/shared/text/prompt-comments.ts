import { collapseExcessBlankLines } from "./newlines";

export function stripPromptComments(text: string): string {
  return text.replace(/\{\{\s*\/\/[\s\S]*?\}\}/g, "");
}

export function cleanPromptText(text: string): string {
  return collapseExcessBlankLines(stripPromptComments(text)).trim();
}
