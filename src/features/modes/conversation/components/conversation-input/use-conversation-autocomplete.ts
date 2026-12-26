import { useCallback, useState, type KeyboardEvent, type RefObject } from "react";
import { getSlashCompletions, type SlashCommand } from "../../../../../shared/lib/slash-commands";
import { filterMentionMatches, findMentionQuery } from "./conversation-input-helpers";

interface UseConversationAutocompleteOptions {
  characterNames: readonly string[];
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  setTextareaValue: (value: string, options?: { cursor?: number; focus?: boolean; saveImmediate?: boolean }) => void;
}

export function useConversationAutocomplete({
  characterNames,
  textareaRef,
  setTextareaValue,
}: UseConversationAutocompleteOptions) {
  const [slashCompletions, setSlashCompletions] = useState<SlashCommand[]>([]);
  const [selectedSlashIndex, setSelectedSlashIndex] = useState(0);
  const [mentionMatches, setMentionMatches] = useState<string[]>([]);
  const [mentionStartPos, setMentionStartPos] = useState(-1);
  const [selectedMentionIndex, setSelectedMentionIndex] = useState(0);

  const clearAutocomplete = useCallback(() => {
    setSlashCompletions([]);
    setSelectedSlashIndex(0);
    setMentionMatches([]);
    setMentionStartPos(-1);
    setSelectedMentionIndex(0);
  }, []);

  const updateAutocomplete = useCallback(
    (value: string, cursorPos: number) => {
      if (value.startsWith("/") && !value.includes(" ") && !value.includes("\n")) {
        const completions = getSlashCompletions(value);
        setSlashCompletions(completions);
        setSelectedSlashIndex(0);
        setMentionMatches([]);
        setMentionStartPos(-1);
        return;
      }

      setSlashCompletions([]);
      setSelectedSlashIndex(0);

      if (characterNames.length > 0) {
        const query = findMentionQuery(value, cursorPos);
        if (query) {
          const matches = filterMentionMatches(characterNames, query.query);
          setMentionMatches(matches);
          setMentionStartPos(query.start);
          setSelectedMentionIndex(0);
          return;
        }
      }

      setMentionMatches([]);
      setMentionStartPos(-1);
    },
    [characterNames],
  );

  const insertSlashCommand = useCallback(
    (command: SlashCommand) => {
      const nextValue = `/${command.name} `;
      setTextareaValue(nextValue, { cursor: nextValue.length, focus: true });
      clearAutocomplete();
    },
    [clearAutocomplete, setTextareaValue],
  );

  const insertMention = useCallback(
    (name: string) => {
      const el = textareaRef.current;
      if (!el || mentionStartPos < 0) return;
      const cursor = el.selectionStart ?? el.value.length;
      const before = el.value.slice(0, mentionStartPos);
      const after = el.value.slice(cursor);
      const inserted = `@${name} `;
      const nextValue = `${before}${inserted}${after}`;
      setTextareaValue(nextValue, { cursor: before.length + inserted.length, focus: true });
      clearAutocomplete();
    },
    [clearAutocomplete, mentionStartPos, setTextareaValue, textareaRef],
  );

  const handleAutocompleteKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
      if (slashCompletions.length > 0) {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          setSelectedSlashIndex((index) => (index + 1) % slashCompletions.length);
          return true;
        }
        if (event.key === "ArrowUp") {
          event.preventDefault();
          setSelectedSlashIndex((index) => (index - 1 + slashCompletions.length) % slashCompletions.length);
          return true;
        }
        if (event.key === "Tab" || (event.key === "Enter" && !event.shiftKey)) {
          event.preventDefault();
          const chosen = slashCompletions[selectedSlashIndex] ?? slashCompletions[0];
          if (chosen) insertSlashCommand(chosen);
          return true;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          clearAutocomplete();
          return true;
        }
      }

      if (mentionMatches.length > 0) {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          setSelectedMentionIndex((index) => (index + 1) % mentionMatches.length);
          return true;
        }
        if (event.key === "ArrowUp") {
          event.preventDefault();
          setSelectedMentionIndex((index) => (index - 1 + mentionMatches.length) % mentionMatches.length);
          return true;
        }
        if (event.key === "Tab" || (event.key === "Enter" && !event.shiftKey)) {
          event.preventDefault();
          const chosen = mentionMatches[selectedMentionIndex] ?? mentionMatches[0];
          if (chosen) insertMention(chosen);
          return true;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          clearAutocomplete();
          return true;
        }
      }

      return false;
    },
    [
      clearAutocomplete,
      insertMention,
      insertSlashCommand,
      mentionMatches,
      selectedMentionIndex,
      selectedSlashIndex,
      slashCompletions,
    ],
  );

  return {
    slashCompletions,
    selectedSlashIndex,
    mentionMatches,
    selectedMentionIndex,
    updateAutocomplete,
    clearAutocomplete,
    insertSlashCommand,
    insertMention,
    handleAutocompleteKeyDown,
  };
}
