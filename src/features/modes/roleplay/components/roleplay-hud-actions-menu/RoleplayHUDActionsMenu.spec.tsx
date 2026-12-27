import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentConfigRow, AgentRunRow } from "../../../../catalog/agents/index";
import type { AgentFailure } from "../../../../../shared/lib/agent-failures";
import { RoleplayHUDActionsMenu } from "./index";

const mocks = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  isPending: false,
  closeEpisode: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
  },
}));

vi.mock("../../../../../shared/api/story-continuity-api", () => ({
  storyContinuityApi: {
    closeEpisode: mocks.closeEpisode,
  },
}));

vi.mock("../../../../catalog/agents/index", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../../catalog/agents/index")>();
  return {
    ...actual,
    useUpdateAgentRunData: () => ({
      mutateAsync: mocks.mutateAsync,
      isPending: mocks.isPending,
    }),
  };
});

vi.mock("../ContextInjectionPanel", () => ({
  ContextInjectionPanel: ({ chatId }: { chatId: string | null }) => (
    <div data-testid="context-injection-panel">Injections for {chatId}</div>
  ),
}));

vi.mock("../../../../catalog/agents/activity", () => ({
  ContinuityIssueChecklist: ({ content, compact }: { content: string; compact?: boolean }) => (
    <div data-testid="continuity-checklist" data-compact={String(Boolean(compact))}>
      {content}
    </div>
  ),
}));

type MenuProps = Parameters<typeof RoleplayHUDActionsMenu>[0];

function makeConfig(overrides: Partial<AgentConfigRow> = {}): AgentConfigRow {
  return {
    id: "cfg-1",
    type: "custom-lore",
    name: "Lore Keeper",
    description: "",
    phase: "post",
    enabled: true,
    connectionId: null,
    promptTemplate: "",
    settings: "{}",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function makeRun(overrides: Partial<AgentRunRow> = {}): AgentRunRow {
  return {
    id: "run-1",
    agentConfigId: "cfg-1",
    agentType: "custom-lore",
    agentName: "Lore Keeper",
    chatId: "chat-1",
    messageId: "msg-1",
    resultType: "custom_note",
    resultData: "  Ancient ruin discovered.  ",
    tokensUsed: 42,
    durationMs: 120,
    success: true,
    error: null,
    createdAt: "2026-01-01T14:30:00Z",
    ...overrides,
  };
}

function makeProps(overrides: Partial<MenuProps> = {}): MenuProps {
  return {
    chatId: "chat-1",
    isAgentProcessing: false,
    thoughtBubbles: [],
    clearThoughtBubbles: vi.fn(),
    dismissThoughtBubble: vi.fn(),
    customAgentRuns: [],
    customAgentRunsLoading: false,
    showEcho: false,
    echoChamberOpen: false,
    toggleEchoChamber: vi.fn(),
    echoMessageCount: 0,
    clearTrackerState: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
}

function findButton(container: HTMLElement, text: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll("button")].find((el) => el.textContent?.includes(text));
}

function setTextareaValue(textarea: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  setter?.call(textarea, value);
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("RoleplayHUDActionsMenu", () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    mocks.mutateAsync.mockReset().mockResolvedValue(undefined);
    mocks.isPending = false;
    mocks.closeEpisode.mockReset().mockResolvedValue({ id: "job-1" });
    mocks.toastSuccess.mockReset();
    mocks.toastError.mockReset();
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
  });

  function renderMenu(props: MenuProps) {
    act(() => {
      root!.render(<RoleplayHUDActionsMenu {...props} />);
    });
  }

  it("shows empty state, processing banner, thought bubbles, and ContinuityIssueChecklist", () => {
    const clearThoughtBubbles = vi.fn();
    const dismissThoughtBubble = vi.fn();

    renderMenu(makeProps());
    expect(container!.textContent).toContain("No agent activity yet");
    expect(container!.textContent).not.toContain("Injections");

    renderMenu(
      makeProps({
        isAgentProcessing: true,
        clearThoughtBubbles,
        dismissThoughtBubble,
        thoughtBubbles: [
          { agentId: "continuity", agentName: "Continuity", content: "Missing key", timestamp: 100 },
          { agentId: "world-state", agentName: "World State", content: "Rain starts falling.", timestamp: 200 },
        ],
      }),
    );

    expect(container!.textContent).toContain("Agents thinking...");
    expect(container!.textContent).not.toContain("No agent activity yet");
    expect(container!.textContent).toContain("2 agents triggered");
    expect(container!.querySelector('[data-testid="continuity-checklist"]')?.textContent).toBe("Missing key");
    expect(container!.querySelector('[data-testid="continuity-checklist"]')?.getAttribute("data-compact")).toBe("true");
    expect(container!.textContent).toContain("Rain starts falling.");

    act(() => {
      container!.querySelector<HTMLButtonElement>('button[aria-label="Dismiss Continuity"]')?.click();
    });
    expect(dismissThoughtBubble).toHaveBeenCalledWith(0);

    act(() => {
      findButton(container!, "Clear all")?.click();
    });
    expect(clearThoughtBubbles).toHaveBeenCalledOnce();
  });

  it("switches to Injections tab, shows latest injectable custom runs, and resets when showInjectionsTab becomes false", () => {
    const injectableConfig = makeConfig({
      id: "cfg-inj",
      type: "custom-prompt",
      name: "Prompt Helper",
      settings: JSON.stringify({ injectAsSection: true }),
    });
    const nonInjectableConfig = makeConfig({
      id: "cfg-plain",
      type: "custom-plain",
      name: "Plain Agent",
      settings: "not-valid-json",
    });
    const runs = [
      makeRun({ id: "run-new", agentType: "custom-prompt", agentName: "Prompt Helper", resultData: "Latest text" }),
      makeRun({ id: "run-old", agentType: "custom-prompt", agentName: "Prompt Helper", resultData: "Older text" }),
      makeRun({ id: "run-other", agentType: "custom-plain", agentName: "Plain Agent", resultData: "Ignored" }),
    ];

    const baseProps = makeProps({
      showInjectionsTab: true,
      agentConfigs: [injectableConfig, nonInjectableConfig],
      customAgentRuns: runs,
    });
    renderMenu(baseProps);

    expect(findButton(container!, "Close Story Episode")).toBeDefined();

    act(() => {
      findButton(container!, "Injections")?.click();
    });

    expect(container!.querySelector('[data-testid="context-injection-panel"]')?.textContent).toContain("chat-1");
    expect(findButton(container!, "Close Story Episode")).toBeUndefined();

    // Collapsible custom prompt sections starts collapsed
    const sectionToggle = findButton(container!, "Custom prompt sections");
    expect(sectionToggle?.getAttribute("aria-expanded")).toBe("false");
    expect(container!.textContent).not.toContain("Latest text");

    act(() => {
      sectionToggle?.click();
    });

    expect(sectionToggle?.getAttribute("aria-expanded")).toBe("true");
    expect(container!.textContent).toContain(
      "Showing the latest saved output per custom agent with Add as Prompt Section enabled.",
    );
    expect(container!.textContent).toContain("Latest text");
    expect(container!.textContent).not.toContain("Older text");
    expect(container!.textContent).not.toContain("Ignored");

    // Transitioning showInjectionsTab to false resets to Activity tab
    renderMenu({ ...baseProps, showInjectionsTab: false });
    expect(container!.querySelector('[data-testid="context-injection-panel"]')).toBeNull();
    expect(findButton(container!, "Close Story Episode")).toBeDefined();
  });

  it("supports inline text and JSON editing with validation for custom agent runs", async () => {
    const onRetryAgent = vi.fn();
    const onClose = vi.fn();
    const textObjectRun = makeRun({
      id: "run-text",
      agentType: "custom-lore",
      agentName: "Lore Keeper",
      resultData: { text: "Original note", extra: 7 },
    });
    const jsonRun = makeRun({
      id: "run-json",
      agentType: "custom-stats",
      agentName: "Stats Bot",
      resultData: { hp: 10 },
    });

    renderMenu(
      makeProps({
        customAgentRuns: [textObjectRun, jsonRun],
        onRetryAgent,
        onClose,
      }),
    );

    expect(container!.textContent).toContain("Original note");
    expect(container!.textContent).toContain('"hp": 10');

    // Edit text-object run and verify merge preserves extra fields
    const editButtons = [...container!.querySelectorAll<HTMLButtonElement>('button[title="Edit output"]')];
    expect(editButtons).toHaveLength(2);

    act(() => {
      editButtons[0]!.click();
    });
    const textArea = container!.querySelector<HTMLTextAreaElement>("textarea")!;
    expect(textArea.value).toBe("Original note");

    act(() => {
      setTextareaValue(textArea, "Updated note");
    });

    await act(async () => {
      findButton(container!, "Save")?.click();
    });

    expect(mocks.mutateAsync).toHaveBeenCalledWith({
      id: "run-text",
      chatId: "chat-1",
      resultData: { text: "Updated note", extra: 7 },
    });

    // Edit JSON run: invalid JSON blocks save and displays error; valid JSON saves
    act(() => {
      container!.querySelectorAll<HTMLButtonElement>('button[title="Edit output"]')[1]!.click();
    });
    const jsonArea = container!.querySelector<HTMLTextAreaElement>("textarea")!;

    act(() => {
      setTextareaValue(jsonArea, "{ invalid json");
    });
    await act(async () => {
      findButton(container!, "Save")?.click();
    });

    expect(mocks.mutateAsync).toHaveBeenCalledTimes(1);
    expect(container!.querySelector("p.text-red-400")?.textContent).toBeTruthy();

    act(() => {
      setTextareaValue(jsonArea, '{"hp": 25}');
    });
    await act(async () => {
      findButton(container!, "Save")?.click();
    });

    expect(mocks.mutateAsync).toHaveBeenLastCalledWith({
      id: "run-json",
      chatId: "chat-1",
      resultData: { hp: 25 },
    });

    // Re-run button on custom run item
    act(() => {
      container!.querySelector<HTMLButtonElement>('button[aria-label="Re-run Lore Keeper"]')?.click();
    });
    expect(onRetryAgent).toHaveBeenCalledWith("custom-lore");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("renders failed agents, retries individual and all failed agents, and handles runnable custom agents", () => {
    const onRetryAgent = vi.fn();
    const onRetryFailedAgents = vi.fn();
    const onClose = vi.fn();
    const failures: AgentFailure[] = [
      {
        agentType: "world-state",
        agentName: "World State",
        error: "Request timed out",
        reasonLabel: "Timeout",
      },
    ];

    renderMenu(
      makeProps({
        agentConfigs: [
          makeConfig({ id: "cfg-custom", type: "custom-a", name: "Custom A" }),
          makeConfig({ id: "cfg-builtin", type: "world-state", name: "World State" }),
        ],
        enabledAgentTypes: new Set(["custom-a", "world-state"]),
        failedAgentTypes: ["world-state"],
        failedAgentFailures: failures,
        onRetryAgent,
        onRetryFailedAgents,
        onClose,
      }),
    );

    expect(container!.textContent).toContain("Failed agents");
    expect(container!.textContent).toContain("World State (Timeout)");
    expect(container!.textContent).toContain("Timeout: Request timed out");

    act(() => {
      container!.querySelector<HTMLButtonElement>('button[aria-label="Retry World State"]')?.click();
    });
    expect(onRetryAgent).toHaveBeenCalledWith("world-state");

    act(() => {
      findButton(container!, "Retry Failed Agents (1)")?.click();
    });
    expect(onRetryFailedAgents).toHaveBeenCalledOnce();

    act(() => {
      findButton(container!, "Custom A")?.click();
    });
    expect(onRetryAgent).toHaveBeenCalledWith("custom-a");
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("handles Close Story Episode success and error toasts, Echo Chamber toggle, and tracker actions", async () => {
    const toggleEchoChamber = vi.fn();
    const clearTrackerState = vi.fn();
    const onRetriggerTrackers = vi.fn();
    const onClose = vi.fn();

    renderMenu(
      makeProps({
        showEcho: true,
        echoChamberOpen: false,
        echoMessageCount: 3,
        toggleEchoChamber,
        clearTrackerState,
        onRetriggerTrackers,
        onClose,
      }),
    );

    const echoButton = findButton(container!, "Echo Chamber Off");
    expect(echoButton?.textContent).toContain("3");
    act(() => {
      echoButton?.click();
    });
    expect(toggleEchoChamber).toHaveBeenCalledWith("chat-1");

    act(() => {
      findButton(container!, "Clear Trackers")?.click();
    });
    expect(clearTrackerState).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledTimes(1);

    act(() => {
      findButton(container!, "Re-run Trackers")?.click();
    });
    expect(onRetriggerTrackers).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledTimes(2);

    // Close episode success
    await act(async () => {
      findButton(container!, "Close Story Episode")?.click();
    });
    expect(mocks.closeEpisode).toHaveBeenCalledWith("chat-1");
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Episode queued for consolidation.");
    expect(onClose).toHaveBeenCalledTimes(3);

    // Close episode failure
    mocks.closeEpisode.mockRejectedValueOnce(new Error("boom"));
    await act(async () => {
      findButton(container!, "Close Story Episode")?.click();
    });
    expect(mocks.toastError).toHaveBeenCalledWith("Couldn't close this episode. Try again.");
    expect(onClose).toHaveBeenCalledTimes(3);
  });
});
