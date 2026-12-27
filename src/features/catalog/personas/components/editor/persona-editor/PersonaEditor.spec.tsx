import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PersonaRow } from "../../../lib/persona-editor-model";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockState = vi.hoisted(() => ({
  personaId: "persona-1" as string | null,
  quoteFormat: "double" as const,
  closePersonaDetail: vi.fn(),
  setEditorDirty: vi.fn(),
  persona: null as PersonaRow | null,
  isLoading: false,
  connections: [] as Array<{ id: string; name: string; provider: string; defaultForAgents?: boolean }>,
  updatePersonaMutateAsync: vi.fn(),
  uploadAvatarMutateAsync: vi.fn(),
  deletePersonaMutateAsync: vi.fn(),
  exportPersona: vi.fn(),
  triggerDownloadWithToast: vi.fn(),
  toastExportError: vi.fn(),
  showConfirmDialog: vi.fn(),
  toastWarning: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  toastDismiss: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    warning: (...args: unknown[]) => mockState.toastWarning(...args),
    error: (...args: unknown[]) => mockState.toastError(...args),
    success: (...args: unknown[]) => mockState.toastSuccess(...args),
    dismiss: (...args: unknown[]) => mockState.toastDismiss(...args),
  },
}));

vi.mock("../../../../../../shared/stores/ui.store", () => ({
  useUIStore: (selector: (state: Record<string, unknown>) => unknown) =>
    selector({
      personaDetailId: mockState.personaId,
      closePersonaDetail: mockState.closePersonaDetail,
      quoteFormat: mockState.quoteFormat,
      setEditorDirty: mockState.setEditorDirty,
      reviewImagePromptsBeforeSend: false,
      imagePortraitWidth: 512,
      imagePortraitHeight: 768,
      imageStyleProfiles: [],
    }),
}));

vi.mock("../../../hooks/use-personas", () => ({
  usePersona: () => ({ data: mockState.persona, isLoading: mockState.isLoading }),
  useUpdatePersona: () => ({ mutateAsync: mockState.updatePersonaMutateAsync }),
  useUploadPersonaAvatar: () => ({ mutateAsync: mockState.uploadAvatarMutateAsync }),
  useDeletePersona: () => ({ mutateAsync: mockState.deletePersonaMutateAsync }),
}));

vi.mock("../../../../connections/index", () => ({
  useConnections: () => ({ data: mockState.connections }),
}));

vi.mock("../../../../../../shared/api/export-api", () => ({
  exportApi: {
    persona: (...args: unknown[]) => mockState.exportPersona(...args),
  },
}));

vi.mock("../../../../../shared/lib/export-feedback", () => ({
  triggerDownloadWithToast: (...args: unknown[]) => mockState.triggerDownloadWithToast(...args),
  toastExportError: (...args: unknown[]) => mockState.toastExportError(...args),
}));

vi.mock("../../../../../../shared/lib/app-dialogs", () => ({
  showConfirmDialog: (...args: unknown[]) => mockState.showConfirmDialog(...args),
}));

vi.mock("../../../../lorebooks/assignment", () => ({
  LorebookAssignmentSection: ({ ownerId, ownerName }: { ownerId: string | null; ownerName: string }) => (
    <div data-testid="lorebook-tab">
      {ownerId}:{ownerName}
    </div>
  ),
}));

vi.mock("../../sprites/PersonaSpritesTab", () => ({
  PersonaSpritesTab: ({ personaId }: { personaId: string }) => <div data-testid="sprites-tab">{personaId}</div>,
}));

vi.mock("../PersonaGalleryTab", () => ({
  PersonaGalleryTab: ({ personaId }: { personaId: string }) => <div data-testid="gallery-tab">{personaId}</div>,
}));

vi.mock("../PersonaColorsTab", () => ({
  PersonaColorsTab: () => <div data-testid="colors-tab" />,
}));

vi.mock("../PersonaStatsTab", () => ({
  PersonaStatsTab: () => <div data-testid="stats-tab" />,
}));

import { PersonaEditor } from "./index";

function makePersona(overrides: Partial<PersonaRow> = {}): PersonaRow {
  return {
    id: "persona-1",
    name: "Kestrel",
    comment: "Scout AU",
    description: "Sharp-eyed traveler.",
    personality: "Dry wit.",
    scenario: "Port city",
    backstory: "Grew up on ships.",
    appearance: "Weathered coat.",
    avatarPath: null,
    isActive: true,
    ...overrides,
  };
}

function setInputValue(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(prototype, "value");
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("PersonaEditor", () => {
  let container: HTMLDivElement;
  let root: Root;

  const mount = () => {
    act(() => {
      root.render(<PersonaEditor />);
    });
  };

  const buttonByText = (text: string) =>
    [...container.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.trim() === text);

  beforeEach(() => {
    vi.clearAllMocks();
    mockState.personaId = "persona-1";
    mockState.isLoading = false;
    mockState.persona = makePersona();
    mockState.connections = [];
    mockState.updatePersonaMutateAsync.mockResolvedValue(mockState.persona);
    mockState.uploadAvatarMutateAsync.mockResolvedValue({});
    mockState.deletePersonaMutateAsync.mockResolvedValue({});
    mockState.exportPersona.mockResolvedValue({ filename: "persona.dekoi.json", data: "{}" });
    mockState.showConfirmDialog.mockResolvedValue(true);

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("renders loaded persona fields and gives every button type='button'", () => {
    mount();

    const nameInput = container.querySelector<HTMLInputElement>('input[aria-label="Persona name"]');
    expect(nameInput?.value).toBe("Kestrel");

    const buttons = [...container.querySelectorAll<HTMLButtonElement>("button")];
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      expect(button.getAttribute("type")).toBe("button");
    }
  });

  it("preserves local unsaved edits when persona refetches while dirty", () => {
    mount();

    const nameInput = container.querySelector<HTMLInputElement>('input[aria-label="Persona name"]')!;
    act(() => {
      setInputValue(nameInput, "Kestrel Revised");
    });

    expect(mockState.setEditorDirty).toHaveBeenLastCalledWith(true);

    mockState.persona = makePersona({ name: "Server Name" });
    mount();

    expect(container.querySelector<HTMLInputElement>('input[aria-label="Persona name"]')?.value).toBe(
      "Kestrel Revised",
    );
  });

  it("guards closing with unsaved changes and supports keep, discard, and save & close", async () => {
    mount();

    const nameInput = container.querySelector<HTMLInputElement>('input[aria-label="Persona name"]')!;
    act(() => {
      setInputValue(nameInput, "Kestrel Edited");
    });

    const backButton = container.querySelector<HTMLButtonElement>('button[aria-label="Back"]')!;
    act(() => {
      backButton.click();
    });
    expect(container.textContent).toContain("You have unsaved changes. Close without saving?");
    expect(mockState.closePersonaDetail).not.toHaveBeenCalled();

    act(() => {
      buttonByText("Keep editing")!.click();
    });
    expect(container.textContent).not.toContain("You have unsaved changes. Close without saving?");

    act(() => {
      backButton.click();
    });
    await act(async () => {
      buttonByText("Save & close")!.click();
    });

    expect(mockState.updatePersonaMutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({ id: "persona-1", name: "Kestrel Edited" }),
    );
    expect(mockState.closePersonaDetail).toHaveBeenCalledTimes(1);
  });

  it("keeps dirty true if an edit occurs mid-save", async () => {
    let resolveSave!: () => void;
    mockState.updatePersonaMutateAsync.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        }),
    );

    mount();
    const nameInput = container.querySelector<HTMLInputElement>('input[aria-label="Persona name"]')!;
    act(() => {
      setInputValue(nameInput, "First Edit");
    });

    act(() => {
      buttonByText("Save")!.click();
    });

    act(() => {
      setInputValue(nameInput, "Second Edit While Saving");
    });

    await act(async () => {
      resolveSave();
    });

    expect(buttonByText("Save")?.disabled).toBe(false);
  });

  it("switches across tabs and edits textarea fields with character counts", () => {
    mount();

    act(() => {
      buttonByText("Personality")!.click();
    });

    const textarea = container.querySelector<HTMLTextAreaElement>("textarea")!;
    expect(textarea.value).toBe("Dry wit.");
    expect(container.textContent).toContain("8 characters");

    act(() => {
      setInputValue(textarea, "Dry wit and calm nerves.");
    });
    expect(container.textContent).toContain("24 characters");

    act(() => {
      buttonByText("Lorebook")!.click();
    });
    expect(container.querySelector('[data-testid="lorebook-tab"]')?.textContent).toBe("persona-1:Kestrel");
  });

  it("confirms delete and closes editor on success", async () => {
    mount();

    const deleteButton = container.querySelector<HTMLButtonElement>('button[aria-label="Delete persona"]')!;
    await act(async () => {
      deleteButton.click();
    });

    expect(mockState.showConfirmDialog).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Delete Persona", tone: "destructive" }),
    );
    expect(mockState.deletePersonaMutateAsync).toHaveBeenCalledWith("persona-1");
    expect(mockState.closePersonaDetail).toHaveBeenCalledTimes(1);
  });

  it("warns when persona card exceeds recommended token limit and dismisses on unmount", () => {
    mockState.persona = makePersona({ description: "a".repeat(13_000) });
    mount();

    expect(mockState.toastWarning).toHaveBeenCalledWith(
      "Persona card is longer than recommended.",
      expect.objectContaining({ id: "persona-card-length-persona-1" }),
    );

    act(() => {
      root.unmount();
    });
    expect(mockState.toastDismiss).toHaveBeenCalledWith("persona-card-length-persona-1");
  });
});
