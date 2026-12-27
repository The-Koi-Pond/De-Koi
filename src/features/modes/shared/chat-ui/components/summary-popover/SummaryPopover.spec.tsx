import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import type { ChatSummaryEntry, ChatSummaryPromptTemplate } from "../../../../../../engine/contracts/types/chat";
import { useUIStore } from "../../../../../../shared/stores/ui.store";
import { SummaryPopover } from "./index";
import {
  clampSummaryContextSize,
  formatSourceSummaryLine,
  formatTokenCount,
  summaryEntryMetaLine,
} from "./summary-popover-helpers";

const mockUseChat = vi.fn();
const mockGenerateMutate = vi.fn();
const mockUpdateMetaMutate = vi.fn();
const mockBulkHideMutate = vi.fn();
const mockUseIsMobile = vi.fn(() => false);

let generateIsPending = false;
let bulkHideIsSuccess = false;

vi.mock("../../../../../catalog/chats/index", () => ({
  useChat: (chatId: string) => mockUseChat(chatId),
  useGenerateSummary: () => ({
    mutate: mockGenerateMutate,
    isPending: generateIsPending,
  }),
  useUpdateChatMetadata: () => ({
    mutate: mockUpdateMetaMutate,
  }),
  useBulkSetMessagesHiddenFromAI: () => ({
    mutate: mockBulkHideMutate,
    isSuccess: bulkHideIsSuccess,
  }),
}));

vi.mock("../../../../../../shared/hooks/use-is-mobile", () => ({
  useIsMobile: () => mockUseIsMobile(),
}));

function setNativeValue(element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const proto = Object.getPrototypeOf(element) as { value?: unknown };
  const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
  descriptor?.set?.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
}

function makeEntry(overrides: Partial<ChatSummaryEntry> = {}): ChatSummaryEntry {
  return {
    id: "entry-1",
    kind: "rolling",
    origin: "manual",
    title: "Chapter 1 recap",
    content: "The party arrived at the tavern.",
    enabled: true,
    sourceMode: "last",
    messageCount: 12,
    tokenEstimate: 120,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("summary-popover-helpers", () => {
  it("clamps context size to [5, 200] rounded", () => {
    expect(clampSummaryContextSize(2)).toBe(5);
    expect(clampSummaryContextSize(250)).toBe(200);
    expect(clampSummaryContextSize(42.6)).toBe(43);
    expect(clampSummaryContextSize(Number.NaN)).toBe(5);
  });

  it("formats token counts cleanly", () => {
    expect(formatTokenCount(0)).toBe("0");
    expect(formatTokenCount(420)).toBe("420");
    expect(formatTokenCount(1000)).toBe("1k");
    expect(formatTokenCount(1850)).toBe("1.9k");
    expect(formatTokenCount(2000)).toBe("2k");
  });

  it("formats entry meta lines for each source mode", () => {
    expect(summaryEntryMetaLine(makeEntry({ sourceMode: "all", messageCount: 25, tokenEstimate: 300 }))).toBe(
      "Full chat (25 messages) | ~300 tokens",
    );
    expect(summaryEntryMetaLine(makeEntry({ sourceMode: "all", messageCount: undefined, tokenEstimate: 300 }))).toBe(
      "Full chat | ~300 tokens",
    );
    expect(
      summaryEntryMetaLine(
        makeEntry({ sourceMode: "range", rangeStartIndex: 3, rangeEndIndex: 10, tokenEstimate: 1000 }),
      ),
    ).toBe("Messages 3-10 | ~1k tokens");
    expect(summaryEntryMetaLine(makeEntry({ sourceMode: "agent", messageCount: undefined, tokenEstimate: 90 }))).toBe(
      "Agent | ~90 tokens",
    );
    expect(summaryEntryMetaLine(makeEntry({ sourceMode: "last", messageCount: 1, tokenEstimate: 45 }))).toBe(
      "1 message | ~45 tokens",
    );
  });

  it("formats source summary lines", () => {
    expect(
      formatSourceSummaryLine({
        sourceMode: "all",
        totalMessageCount: 0,
        contextSize: 50,
        rangeStart: 1,
        rangeEnd: 1,
      }),
    ).toBe("No messages yet");
    expect(
      formatSourceSummaryLine({
        sourceMode: "all",
        totalMessageCount: 14,
        contextSize: 50,
        rangeStart: 1,
        rangeEnd: 14,
      }),
    ).toBe("Full chat: 14 messages");
    expect(
      formatSourceSummaryLine({
        sourceMode: "range",
        totalMessageCount: 40,
        contextSize: 50,
        rangeStart: 5,
        rangeEnd: 20,
      }),
    ).toBe("Messages 5-20 of 40");
    expect(
      formatSourceSummaryLine({
        sourceMode: "last",
        totalMessageCount: 40,
        contextSize: 25,
        rangeStart: 1,
        rangeEnd: 40,
      }),
    ).toBe("Last 25 of 40 messages");
  });
});

describe("SummaryPopover", () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    generateIsPending = false;
    bulkHideIsSuccess = false;
    mockUseIsMobile.mockReturnValue(false);
    mockUseChat.mockReturnValue({
      data: {
        id: "chat-1",
        metadata: {
          summary: null,
          summaryEntries: [],
          summaryPromptTemplates: [],
          activeSummaryPromptTemplateId: null,
        },
      },
    });
    useUIStore.setState({
      summaryPopoverSettings: {
        sourceMode: "all",
        contextSize: null,
        rangeStart: null,
        rangeEnd: null,
        hideSummarizedMessages: false,
        collapseHiddenMessages: false,
      },
    });
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount();
      });
    }
    root = null;
    container?.remove();
    container = null;
    vi.clearAllMocks();
  });

  function renderPopover(props: Partial<Parameters<typeof SummaryPopover>[0]> = {}) {
    const onClose = props.onClose ?? vi.fn();
    const onContextSizeChange = props.onContextSizeChange ?? vi.fn();
    act(() => {
      root = createRoot(container!);
      root.render(
        <SummaryPopover
          chatId="chat-1"
          summary={null}
          contextSize={50}
          totalMessageCount={30}
          onContextSizeChange={onContextSizeChange}
          onClose={onClose}
          {...props}
        />,
      );
    });
    return { onClose, onContextSizeChange };
  }

  it("ensures every rendered button has type='button' and dismisses on Escape", () => {
    const { onClose } = renderPopover();

    const settingsBtn = container!.querySelector<HTMLButtonElement>('button[title="Summary settings"]');
    expect(settingsBtn).not.toBeNull();
    act(() => {
      settingsBtn!.click();
    });

    const buttons = Array.from(container!.querySelectorAll("button"));
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      expect(button.getAttribute("type")).toBe("button");
    }

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("dismisses on outside mousedown after animation frame but stays open on inside mousedown", () => {
    const originalRaf = window.requestAnimationFrame;
    const queued: FrameRequestCallback[] = [];
    window.requestAnimationFrame = (cb) => {
      queued.push(cb);
      return queued.length;
    };

    try {
      const { onClose } = renderPopover();

      // Before RAF runs, outside mousedown should not dismiss.
      act(() => {
        document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      });
      expect(onClose).not.toHaveBeenCalled();

      // Flush RAF to register outside listener.
      act(() => {
        for (const cb of queued) cb(0);
      });

      // Inside mousedown does not dismiss.
      const header = container!.querySelector("span");
      act(() => {
        header!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      });
      expect(onClose).not.toHaveBeenCalled();

      // Outside mousedown dismisses.
      act(() => {
        document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      window.requestAnimationFrame = originalRaf;
    }
  });

  it("renders via portal into document.body on mobile and closes on backdrop click", () => {
    mockUseIsMobile.mockReturnValue(true);
    const { onClose } = renderPopover();

    expect(container!.innerHTML).toBe("");
    const backdrop = document.body.querySelector<HTMLDivElement>("div.fixed.inset-0");
    expect(backdrop).not.toBeNull();

    act(() => {
      backdrop!.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("clamps last context size on blur and shows range warning above 200 messages", () => {
    const { onContextSizeChange } = renderPopover({ totalMessageCount: 300 });

    const settingsBtn = container!.querySelector<HTMLButtonElement>('button[title="Summary settings"]');
    act(() => {
      settingsBtn!.click();
    });

    const lastBtn = Array.from(container!.querySelectorAll("button")).find((btn) => btn.textContent === "Last");
    act(() => {
      lastBtn!.click();
    });

    const recentInput = container!.querySelector<HTMLInputElement>('input[aria-label="Recent messages"]');
    expect(recentInput).not.toBeNull();

    act(() => {
      recentInput!.focus();
      setNativeValue(recentInput!, "999");
    });
    act(() => {
      recentInput!.blur();
    });
    expect(onContextSizeChange).toHaveBeenCalledWith(200);
    expect(useUIStore.getState().summaryPopoverSettings.contextSize).toBe(200);

    const rangeBtn = Array.from(container!.querySelectorAll("button")).find((btn) => btn.textContent === "Range");
    act(() => {
      rangeBtn!.click();
    });
    expect(container!.textContent).toContain("Choose 200 messages or fewer.");
  });

  it("supports prompt template creation, duplication, and deletion", () => {
    const existing: ChatSummaryPromptTemplate = {
      id: "tpl-1",
      name: "Scene focus",
      prompt: "Focus on location changes.",
    };
    mockUseChat.mockReturnValue({
      data: {
        id: "chat-1",
        metadata: {
          summary: null,
          summaryEntries: [],
          summaryPromptTemplates: [existing],
          activeSummaryPromptTemplateId: "tpl-1",
        },
      },
    });

    renderPopover();
    const settingsBtn = container!.querySelector<HTMLButtonElement>('button[title="Summary settings"]');
    act(() => {
      settingsBtn!.click();
    });

    // Duplicate template
    const duplicateBtn = container!.querySelector<HTMLButtonElement>('button[aria-label="Duplicate Scene focus"]');
    expect(duplicateBtn).not.toBeNull();
    act(() => {
      duplicateBtn!.click();
    });
    expect(mockUpdateMetaMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "chat-1",
        summaryPromptTemplates: expect.arrayContaining([
          existing,
          expect.objectContaining({ name: "Scene focus Copy", prompt: existing.prompt }),
        ]),
      }),
    );

    // Delete active template clears activeSummaryPromptTemplateId
    const deleteBtn = container!.querySelector<HTMLButtonElement>('button[aria-label="Delete Scene focus"]');
    act(() => {
      deleteBtn!.click();
    });
    expect(mockUpdateMetaMutate).toHaveBeenLastCalledWith({
      id: "chat-1",
      summaryPromptTemplates: [],
      activeSummaryPromptTemplateId: null,
    });
  });

  it("generates summary and hides summarized messages when enabled", () => {
    useUIStore.setState({
      summaryPopoverSettings: {
        sourceMode: "last",
        contextSize: 20,
        rangeStart: null,
        rangeEnd: null,
        hideSummarizedMessages: true,
        collapseHiddenMessages: false,
      },
    });
    mockGenerateMutate.mockImplementation((_input, options) => {
      options?.onSuccess?.({ summary: "Fresh recap.", messageIds: ["m1", "m2"] });
    });

    renderPopover({ totalMessageCount: 40 });
    const generateBtn = Array.from(container!.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("Generate"),
    );
    act(() => {
      generateBtn!.click();
    });

    expect(mockGenerateMutate).toHaveBeenCalledWith(
      {
        chatId: "chat-1",
        sourceMode: "last",
        contextSize: 20,
        promptTemplateId: null,
      },
      expect.any(Object),
    );
    expect(mockBulkHideMutate).toHaveBeenCalledWith({ messageIds: ["m1", "m2"], hidden: true });
    expect(container!.textContent).toContain("Fresh recap.");
  });

  it("toggles, edits, and deletes summary entries and shows high token warning", () => {
    const entry = makeEntry({ id: "entry-1", tokenEstimate: 1900, content: "Long summary text" });
    mockUseChat.mockReturnValue({
      data: {
        id: "chat-1",
        metadata: {
          summary: entry.content,
          summaryEntries: [entry],
        },
      },
    });

    renderPopover({ summary: entry.content });

    expect(container!.textContent).toContain("1 summary entry");
    expect(container!.textContent).toContain("~1.9k tokens");

    // Toggle entry disabled
    const toggleBtn = container!.querySelector<HTMLButtonElement>('button[aria-label="Disable Chapter 1 recap"]');
    act(() => {
      toggleBtn!.click();
    });
    expect(mockUpdateMetaMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "chat-1",
        summary: null,
        summaryEntries: [expect.objectContaining({ id: "entry-1", enabled: false })],
      }),
    );

    // Click entry to edit and save updated text
    const editTrigger = Array.from(container!.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("Chapter 1 recap"),
    );
    act(() => {
      editTrigger!.click();
    });

    const textarea = container!.querySelector<HTMLTextAreaElement>('textarea[aria-label="Summary text"]');
    expect(textarea).not.toBeNull();
    act(() => {
      setNativeValue(textarea!, "Updated recap text");
    });

    const saveBtn = Array.from(container!.querySelectorAll("button")).find((btn) => btn.textContent === "Save");
    act(() => {
      saveBtn!.click();
    });
    expect(mockUpdateMetaMutate).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: "chat-1",
        summary: "Updated recap text",
        summaryEntries: [expect.objectContaining({ id: "entry-1", content: "Updated recap text" })],
      }),
    );

    // Delete entry
    const deleteBtn = container!.querySelector<HTMLButtonElement>('button[aria-label="Delete Chapter 1 recap"]');
    act(() => {
      deleteBtn!.click();
    });
    expect(mockUpdateMetaMutate).toHaveBeenLastCalledWith({
      id: "chat-1",
      summary: null,
      summaryEntries: [],
    });
  });

  it("appends a manual summary entry when saving new text from the empty state", () => {
    renderPopover({ summary: null });

    const previewBtn = Array.from(container!.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("No summary yet"),
    );
    act(() => {
      previewBtn!.click();
    });

    const textarea = container!.querySelector<HTMLTextAreaElement>('textarea[aria-label="Summary text"]');
    act(() => {
      setNativeValue(textarea!, "Handwritten summary");
    });

    const saveBtn = Array.from(container!.querySelectorAll("button")).find((btn) => btn.textContent === "Save");
    act(() => {
      saveBtn!.click();
    });

    expect(mockUpdateMetaMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "chat-1",
        summary: "Handwritten summary",
        summaryEntries: [
          expect.objectContaining({
            content: "Handwritten summary",
            origin: "manual",
            sourceMode: "last",
            title: "Manual summary",
          }),
        ],
      }),
    );
  });
});
