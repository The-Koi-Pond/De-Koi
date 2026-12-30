import { lazy, type ReactNode } from "react";

const CharacterEditor = lazy(() =>
  import("../../features/catalog/characters/shell").then((module) => ({ default: module.CharacterEditor })),
);
const CharacterLibraryView = lazy(() =>
  import("../../features/catalog/characters/shell").then((module) => ({ default: module.CharacterLibraryView })),
);
const LorebookEditor = lazy(() =>
  import("../../features/catalog/lorebooks/shell").then((module) => ({ default: module.LorebookEditor })),
);
const PresetEditor = lazy(() =>
  import("../../features/catalog/presets/shell").then((module) => ({ default: module.PresetEditor })),
);
const ConnectionEditor = lazy(() =>
  import("../../features/shell/connections/shell").then((module) => ({ default: module.ConnectionEditor })),
);
const AgentEditor = lazy(() =>
  import("../../features/catalog/agents/shell").then((module) => ({ default: module.AgentEditor })),
);
const ToolEditor = lazy(() =>
  import("../../features/catalog/agents/shell").then((module) => ({ default: module.ToolEditor })),
);
const PersonaEditor = lazy(() =>
  import("../../features/catalog/personas/shell").then((module) => ({ default: module.PersonaEditor })),
);
const RegexScriptEditor = lazy(() =>
  import("../../features/catalog/regex-scripts/shell").then((module) => ({ default: module.RegexScriptEditor })),
);

export type DetailRouteState = {
  characterDetailId: string | null;
  characterLibraryOpen: boolean;
  lorebookDetailId: string | null;
  presetDetailId: string | null;
  connectionDetailId: string | null;
  agentDetailId: string | null;
  toolDetailId: string | null;
  personaDetailId: string | null;
  regexDetailId: string | null;
};

export function getDetailRouteView(state: DetailRouteState): ReactNode | null {
  if (state.regexDetailId) return <RegexScriptEditor />;
  if (state.personaDetailId) return <PersonaEditor />;
  if (state.toolDetailId) return <ToolEditor />;
  if (state.agentDetailId) return <AgentEditor />;
  if (state.connectionDetailId) return <ConnectionEditor />;
  if (state.presetDetailId) return <PresetEditor />;
  if (state.characterDetailId) return <CharacterEditor />;
  if (state.characterLibraryOpen) return <CharacterLibraryView />;
  if (state.lorebookDetailId) return <LorebookEditor />;
  return null;
}
