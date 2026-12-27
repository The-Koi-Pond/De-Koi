import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Chat } from "../../../../../../engine/contracts/types/chat";
import { chatKeys } from "../../../../../catalog/chats/index";
import type { SaveMomentSummaryDraft } from "../../lib/save-moment";
import { SummariesEditorModal } from "./index";
import {
  buildSummaryEntries,
  computeSummaryDelta,
  formatBackfillNotice,
  weekRangeLabel,
} from "./summaries-editor-helpers";

const updateMutateMock = vi.fn();
const updateResetMock = vi.fn();
const backfillMutateMock = vi.fn();
const backfillResetMock = vi.fn();

let updateMutationState = {
  mutate: updateMutateMock,
  reset: updateResetMock,
  isPending: false,
  isError: false,
  error: null as unknown,
};

let backfillMutationState = {
  mutate: backfillMutateMock,
  reset: backfillResetMock,
  isPending: false,
  isError: false,
  error: null as unknown,
};

vi.mock("../../../../../catalog/chats/index", async () => {
  const actual = await vi.importActual<typeof import("../../../../../catalog/chats/index")>(
    "../../../../../catalog/chats/index",
  );
  return {
    ...actual,
    useUpdateChatSummaries: () => updateMutationState,
    useBackfillConversationSummaries: () => backfillMutationState,
  };
});

function makeChat(metadata: Record<string, unknown> | string = {}): Chat {
  return {
    id: "chat-1",
    name: "Test Chat",
    mode: "conversation",
    characterIds: ["char-1"],
    groupId: null,
    personaId: null,
    promptPresetId: null,
    connectionId: null,
    connectedChatId: null,
    folderId: null,
    sortOrder: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    metadata: metadata as Chat["metadata"],
  };
}

function setTextareaValue(textarea: HTMLTextAreaElement, value: string) {
  const descriptor = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value");
  descriptor?.set?.call(textarea, value);
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("summaries-editor-helpers", () => {
  it("computes Sunday across month and year boundaries for weekRangeLabel", () => {
    expect(weekRangeLabel("29.12.2025")).toBe("Week of 29.12.2025 – 04.01.2026");
    expect(weekRangeLabel("05.01.2026")).toBe("Week of 05.01.2026 – 11.01.2026");
  });

  it("orders consolidated weeks ascending before non-consolidated days and hides days inside weeks", () => {
    const entries = buildSummaryEntries({
      weekSummaries: {
        "12.01.2026": { summary: "Week two", keyDetails: [] },
        "05.01.2026": { summary: "Week one", keyDetails: ["Met Alex"] },
      },
      daySummaries: {
        "19.01.2026": { summary: "Monday after", keyDetails: [] },
        "07.01.2026": { summary: "Covered by week one", keyDetails: [] },
        "11.01.2026": { summary: "Sunday covered by week one", keyDetails: [] },
        "04.01.2026": { summary: "Day before week one", keyDetails: [] },
      },
    });

    expect(entries.map((entry) => entry.id)).toEqual([
      "week:05.01.2026",
      "week:12.01.2026",
      "day:04.01.2026",
      "day:19.01.2026",
    ]);
  });

  it("computes delta with only modified entries", () => {
    const snapshot = {
      daySummaries: {
        "04.01.2026": { summary: "Unchanged", keyDetails: ["a"] },
        "19.01.2026": { summary: "Old", keyDetails: [] },
      },
      weekSummaries: {
        "05.01.2026": { summary: "Week", keyDetails: [] },
      },
    };
    const current = {
      daySummaries: {
        "04.01.2026": { summary: "Unchanged", keyDetails: ["a"] },
        "19.01.2026": { summary: "Updated", keyDetails: ["new detail"] },
      },
      weekSummaries: {
        "05.01.2026": { summary: "Week", keyDetails: [] },
      },
    };

    expect(computeSummaryDelta(current, snapshot)).toEqual({
      daySummaries: {
        "19.01.2026": { summary: "Updated", keyDetails: ["new detail"] },
      },
    });
  });

  it("formats backfill notices for empty, added, remaining, and failed states", () => {
    expect(
      formatBackfillNotice({
        generatedDays: [],
        consolidatedWeeks: [],
        failedDays: [],
        failedWeeks: [],
        remainingMissingDayCount: 0,
      }),
    ).toBe("No missing summaries found.");

    expect(
      formatBackfillNotice({
        generatedDays: ["01.01.2026"],
        consolidatedWeeks: [],
        failedDays: [],
        failedWeeks: [],
        remainingMissingDayCount: 1,
      }),
    ).toBe("Added 1 summary · 1 older day remains");

    expect(
      formatBackfillNotice({
        generatedDays: [],
        consolidatedWeeks: [],
        failedDays: [{ date: "01.01.2026", error: "boom" }],
        failedWeeks: [],
        remainingMissingDayCount: 3,
      }),
    ).toBe("No summaries added · 3 older days remain · 1 failed");
  });
});

describe("SummariesEditorModal", () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;
  let queryClient: QueryClient;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    updateMutateMock.mockReset();
    updateResetMock.mockReset();
    backfillMutateMock.mockReset();
    backfillResetMock.mockReset();
    updateMutationState = {
      mutate: updateMutateMock,
      reset: updateResetMock,
      isPending: false,
      isError: false,
      error: null,
    };
    backfillMutationState = {
      mutate: backfillMutateMock,
      reset: backfillResetMock,
      isPending: false,
      isError: false,
      error: null,
    };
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
    queryClient.clear();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  });

  async function renderModal(props: {
    chat: Chat;
    open: boolean;
    onClose?: () => void;
    saveMomentDraft?: SaveMomentSummaryDraft | null;
  }) {
    const onClose = props.onClose ?? vi.fn();
    await act(async () => {
      if (!root) root = createRoot(container!);
      root.render(
        <QueryClientProvider client={queryClient}>
          <SummariesEditorModal
            chat={props.chat}
            open={props.open}
            onClose={onClose}
            saveMomentDraft={props.saveMomentDraft}
          />
        </QueryClientProvider>,
      );
    });
    return { onClose };
  }

  it("returns null when closed and renders empty state when opened with no summaries", async () => {
    const chat = makeChat({});
    await renderModal({ chat, open: false });
    expect(container!.innerHTML).toBe("");

    await renderModal({ chat, open: true });
    expect(container!.textContent).toContain("Automatic Summarization");
    expect(container!.textContent).toContain(
      "No summaries yet — come back after your first day of chatting has ended.",
    );
    const buttons = Array.from(container!.querySelectorAll("button"));
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      expect(button.getAttribute("type")).toBe("button");
    }
  });

  it("refetches chat detail on open, parses string metadata, edits entries, and saves only the delta", async () => {
    const staleChat = makeChat({
      daySummaries: { "01.01.2026": { summary: "Stale", keyDetails: [] } },
    });
    const freshChat = makeChat(
      JSON.stringify({
        weekSummaries: {
          "05.01.2026": { summary: "Week recap", keyDetails: ["Met Sam"] },
        },
        daySummaries: {
          "06.01.2026": { summary: "Covered day", keyDetails: [] },
          "15.01.2026": { summary: "Standalone day", keyDetails: ["Bought tea"] },
        },
      }),
    );

    vi.spyOn(queryClient, "refetchQueries").mockImplementation(async () => {
      queryClient.setQueryData(chatKeys.detail(staleChat.id), freshChat);
    });

    const onClose = vi.fn();
    updateMutateMock.mockImplementation((_vars, options?: { onSuccess?: () => void }) => {
      options?.onSuccess?.();
    });

    await renderModal({ chat: staleChat, open: true, onClose });

    expect(container!.textContent).toContain("Week of 05.01.2026 – 11.01.2026");
    expect(container!.textContent).toContain("15.01.2026");
    expect(container!.textContent).not.toContain("06.01.2026");

    // Expand all and edit standalone day
    const expandAllBtn = Array.from(container!.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "Expand all",
    )!;
    await act(async () => {
      expandAllBtn.click();
    });

    const summaryTextarea = container!.querySelector(
      'textarea[aria-label="Summary for 15.01.2026"]',
    ) as HTMLTextAreaElement;
    await act(async () => {
      setTextareaValue(summaryTextarea, "Updated standalone day");
    });

    // Backfill should be disabled with tooltip while dirty
    const backfillBtn = Array.from(container!.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("Backfill"),
    )!;
    expect(backfillBtn.disabled).toBe(true);
    expect(backfillBtn.getAttribute("title")).toBe("Save your edits before backfilling");

    // Save delta
    const saveBtn = Array.from(container!.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "Save",
    )!;
    expect(saveBtn.disabled).toBe(false);
    await act(async () => {
      saveBtn.click();
    });

    expect(updateMutateMock).toHaveBeenCalledWith(
      {
        id: "chat-1",
        daySummaries: {
          "15.01.2026": { summary: "Updated standalone day", keyDetails: ["Bought tea"] },
        },
      },
      expect.objectContaining({ onSuccess: expect.any(Function) }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("applies saveMomentDraft, shows callout banner, and auto-expands the target day", async () => {
    const chat = makeChat({});
    vi.spyOn(queryClient, "refetchQueries").mockResolvedValue(undefined);

    const draft: SaveMomentSummaryDraft = {
      source: {
        chatId: "chat-9",
        messageId: "msg-42",
        role: "assistant",
        content: "Remember the lighthouse key.",
      },
      dateKey: "20.01.2026",
      detail: "Save Moment from assistant. Source chat chat-9, message msg-42: Remember the lighthouse key.",
    };

    await renderModal({ chat, open: true, saveMomentDraft: draft });

    expect(container!.textContent).toContain("20.01.2026");
    expect(container!.textContent).toContain("chat-9");
    expect(container!.textContent).toContain("msg-42");

    const dayHeader = Array.from(container!.querySelectorAll("button[aria-expanded]")).find((btn) =>
      btn.textContent?.includes("20.01.2026"),
    );
    expect(dayHeader?.getAttribute("aria-expanded")).toBe("true");

    const saveBtn = Array.from(container!.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "Save",
    )!;
    expect(saveBtn.disabled).toBe(false);
  });

  it("runs backfill, refetches chat detail, reloads drafts, and displays formatted notice", async () => {
    const chat = makeChat({});
    const updatedChat = makeChat({
      daySummaries: {
        "18.01.2026": { summary: "Backfilled day", keyDetails: ["Found clue"] },
      },
    });

    const refetchSpy = vi.spyOn(queryClient, "refetchQueries").mockResolvedValue(undefined);
    backfillMutateMock.mockImplementation(
      (_vars, options?: { onSuccess?: (result: Record<string, unknown>) => void }) => {
        refetchSpy.mockImplementationOnce(async () => {
          queryClient.setQueryData(chatKeys.detail(chat.id), updatedChat);
        });
        options?.onSuccess?.({
          generatedDays: ["18.01.2026"],
          consolidatedWeeks: [],
          failedDays: [],
          failedWeeks: [],
          remainingMissingDayCount: 0,
        });
      },
    );

    await renderModal({ chat, open: true });

    const backfillBtn = Array.from(container!.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("Backfill"),
    )!;
    await act(async () => {
      backfillBtn.click();
    });

    expect(backfillMutateMock).toHaveBeenCalledWith(
      { chatId: "chat-1", maxMissingDays: 14 },
      expect.objectContaining({ onSuccess: expect.any(Function) }),
    );
    expect(container!.textContent).toContain("18.01.2026");
    expect(container!.textContent).toContain("Added 1 summary");
  });

  it("displays save and backfill error messages when mutations fail", async () => {
    updateMutationState = {
      ...updateMutationState,
      isError: true,
    };
    backfillMutationState = {
      ...backfillMutationState,
      isError: true,
      error: new Error("Internal failure"),
    };

    await renderModal({ chat: makeChat({}), open: true });

    expect(container!.textContent).toContain("Save failed — try again.");
    expect(container!.textContent).toContain("Backfill didn't finish. Check this chat's connection, then try again.");
  });
});
