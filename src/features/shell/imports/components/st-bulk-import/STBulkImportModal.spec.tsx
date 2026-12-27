import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  STBulkCardCheck,
  STBulkImportPhase,
  STBulkImportProgress,
  STBulkImportResult,
  STBulkScanResult,
  STBulkSelectionState,
  STBulkTagImportMode,
} from "../../lib/st-bulk-import-model";

interface MockController {
  folderPath: string;
  phase: STBulkImportPhase;
  scanResult: STBulkScanResult | null;
  selection: STBulkSelectionState;
  importResult: STBulkImportResult | null;
  cardCheck: STBulkCardCheck | null;
  progress: STBulkImportProgress | null;
  error: string;
  characterTagImportMode: STBulkTagImportMode;
  picking: boolean;
  showFolderBrowser: boolean;
  browserPath: string;
  browserFolders: string[];
  browserLoading: boolean;
  builtinPresetCount: number;
  selectedCount: number;
  hasAnySelected: boolean;
  setFolderPath: ReturnType<typeof vi.fn>;
  setCharacterTagImportMode: ReturnType<typeof vi.fn>;
  reset: ReturnType<typeof vi.fn>;
  scan: ReturnType<typeof vi.fn>;
  browse: ReturnType<typeof vi.fn>;
  loadDirectory: ReturnType<typeof vi.fn>;
  selectBrowserFolder: ReturnType<typeof vi.fn>;
  updateCategorySelection: ReturnType<typeof vi.fn>;
  toggleCategoryItem: ReturnType<typeof vi.fn>;
  importSelected: ReturnType<typeof vi.fn>;
}

const mocks = vi.hoisted(() => ({
  controller: null as unknown as MockController,
  openModal: vi.fn(),
}));

vi.mock("../../hooks/use-st-bulk-import-controller", () => ({
  useSTBulkImportController: () => mocks.controller,
}));

vi.mock("../../../../../shared/stores/ui.store", () => ({
  useUIStore: {
    getState: () => ({
      openModal: mocks.openModal,
    }),
  },
}));

import { STBulkImportModal } from "./index";

function createController(overrides: Partial<MockController> = {}): MockController {
  return {
    folderPath: "",
    phase: "input",
    scanResult: null,
    selection: {
      characters: [],
      chats: [],
      groupChats: [],
      presets: [],
      lorebooks: [],
      backgrounds: [],
      personas: [],
    },
    importResult: null,
    cardCheck: null,
    progress: null,
    error: "",
    characterTagImportMode: "all",
    picking: false,
    showFolderBrowser: false,
    browserPath: "",
    browserFolders: [],
    browserLoading: false,
    builtinPresetCount: 0,
    selectedCount: 0,
    hasAnySelected: false,
    setFolderPath: vi.fn(),
    setCharacterTagImportMode: vi.fn(),
    reset: vi.fn(),
    scan: vi.fn(),
    browse: vi.fn(),
    loadDirectory: vi.fn(),
    selectBrowserFolder: vi.fn(),
    updateCategorySelection: vi.fn(),
    toggleCategoryItem: vi.fn(),
    importSelected: vi.fn(),
    ...overrides,
  };
}

function createSampleScanResult(): STBulkScanResult {
  return {
    success: true,
    dataDir: "/st/data/default-user",
    characters: [{ id: "char-1", path: "/c/1.png", name: "Alice", format: "png", modifiedAt: "2026-01-15T10:00:00Z" }],
    chats: [
      {
        id: "chat-1",
        path: "/ch/1.jsonl",
        name: "intro.jsonl",
        characterName: "Alice",
        folderName: "Alice",
        modifiedAt: null,
      },
    ],
    groupChats: [
      {
        id: "group-1",
        path: "/g/1.jsonl",
        name: "tavern.jsonl",
        groupName: "Tavern Crew",
        members: ["Alice", "Bob"],
        modifiedAt: null,
      },
    ],
    presets: [
      { id: "preset-1", path: "/p/1.json", name: "Default", isBuiltin: true, modifiedAt: null },
      { id: "preset-2", path: "/p/2.json", name: "My Custom", isBuiltin: false, modifiedAt: null },
    ],
    lorebooks: [{ id: "lore-1", path: "/l/1.json", name: "World Lore", modifiedAt: null }],
    backgrounds: [{ id: "bg-1", path: "/b/1.png", name: "forest.png", modifiedAt: null }],
    personas: [{ id: "per-1", path: "/pe/1.json", name: "Traveler", description: "Wandering bard", modifiedAt: null }],
  };
}

describe("STBulkImportModal", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mocks.openModal.mockClear();
    mocks.controller = createController();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  const buttonByText = (label: string) =>
    Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent?.trim() === label);

  it("renders input phase, inline folder browser navigation, and enforces type=button on all buttons", () => {
    mocks.controller = createController({
      folderPath: "C:\\Users\\demo\\SillyTavern",
      showFolderBrowser: true,
      browserPath: "C:\\Users\\demo\\SillyTavern",
      browserFolders: ["data", "public"],
    });

    act(() => root.render(<STBulkImportModal open onClose={() => {}} />));

    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>("button"));
    expect(buttons.length).toBeGreaterThan(0);
    for (const btn of buttons) {
      expect(btn.getAttribute("type")).toBe("button");
    }

    const upButton = document.querySelector<HTMLButtonElement>('button[aria-label="Up one folder"]')!;
    act(() => upButton.click());
    expect(mocks.controller.loadDirectory).toHaveBeenCalledWith("C:\\Users\\demo");

    act(() => buttonByText("data")!.click());
    expect(mocks.controller.loadDirectory).toHaveBeenCalledWith("C:\\Users\\demo\\SillyTavern\\data");

    act(() => buttonByText("Select This Folder")!.click());
    expect(mocks.controller.selectBrowserFolder).toHaveBeenCalledOnce();

    act(() => buttonByText("Scan Folder")!.click());
    expect(mocks.controller.scan).toHaveBeenCalledOnce();
  });

  it("renders preview phase with all 7 categories, built-in preset notice, and tag import options", () => {
    const scanResult = createSampleScanResult();
    mocks.controller = createController({
      phase: "preview",
      scanResult,
      selection: {
        characters: ["char-1"],
        chats: ["chat-1"],
        groupChats: ["group-1"],
        presets: ["preset-2"],
        lorebooks: ["lore-1"],
        backgrounds: ["bg-1"],
        personas: ["per-1"],
      },
      builtinPresetCount: 1,
      selectedCount: 7,
      hasAnySelected: true,
      characterTagImportMode: "all",
    });

    act(() => root.render(<STBulkImportModal open onClose={() => {}} />));

    expect(document.body.textContent).toContain("/st/data/default-user");
    expect(document.body.textContent).toContain("Choose exactly what to import");
    expect(document.body.textContent).toContain("7 selected");
    expect(document.body.textContent).toContain("Built-in");
    expect(document.body.textContent).toContain("Imported character tags");
    expect(document.body.textContent).toContain("Tavern Crew");
    expect(document.body.textContent).toContain("Wandering bard");

    const noneTagRadio = document.querySelector<HTMLInputElement>(
      'input[name="bulkCharacterTagImportMode"][value="none"]',
    )!;
    act(() => noneTagRadio.click());
    expect(mocks.controller.setCharacterTagImportMode).toHaveBeenCalledWith("none");

    act(() => buttonByText("Import Selected")!.click());
    expect(mocks.controller.importSelected).toHaveBeenCalledOnce();
  });

  it("renders importing phase with progress bar and non-zero imported counts", () => {
    mocks.controller = createController({
      phase: "importing",
      progress: {
        category: "Characters",
        item: "Alice.png",
        current: 2,
        total: 4,
        imported: {
          characters: 2,
          chats: 1,
          groupChats: 0,
          presets: 0,
          lorebooks: 0,
          backgrounds: 0,
          personas: 0,
        },
      },
    });

    act(() => root.render(<STBulkImportModal open onClose={() => {}} />));

    expect(document.body.textContent).toContain("Importing your data...");
    expect(document.body.textContent).toContain("2 / 4");
    expect(document.body.textContent).toContain("Alice.png");
    expect(document.body.textContent).toContain("Characters: 2");
    expect(document.body.textContent).toContain("Chats: 1");
    expect(document.body.textContent).not.toContain("Lorebooks: 0");
  });

  it("renders done phase with flagged card check review action and closes cleanly", () => {
    const onClose = vi.fn();
    mocks.controller = createController({
      phase: "done",
      importResult: {
        success: true,
        imported: {
          characters: 2,
          chats: 1,
          groupChats: 0,
          presets: 1,
          lorebooks: 0,
          backgrounds: 0,
          personas: 1,
        },
        characterIds: ["c-1", "c-2"],
        errors: ["Skipped broken preset"],
      },
      cardCheck: { status: "done", checked: 2, flagged: 1 },
    });

    act(() => root.render(<STBulkImportModal open onClose={onClose} />));

    expect(document.body.textContent).toContain("Import complete!");
    expect(document.body.textContent).toContain("1 of 2 imported cards has something that may trip up the model.");
    expect(document.body.textContent).toContain("Skipped broken preset");

    act(() => buttonByText("Review")!.click());
    expect(mocks.controller.reset).toHaveBeenCalledOnce();
    expect(mocks.openModal).toHaveBeenCalledWith("card-check", { characterIds: ["c-1", "c-2"] });

    act(() => buttonByText("Done")!.click());
    expect(mocks.controller.reset).toHaveBeenCalledTimes(2);
    expect(onClose).toHaveBeenCalledOnce();
  });
});
