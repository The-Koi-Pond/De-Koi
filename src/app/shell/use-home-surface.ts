import { useChatStore } from "../../shared/stores/chat.store";
import { useUIStore } from "../../shared/stores/ui.store";

export function useIsHomeSurface(
  dekiOpen: boolean,
  { panelsBesidePage = false }: { panelsBesidePage?: boolean } = {},
): boolean {
  const activeChatId = useChatStore((s) => s.activeChatId);
  const hasOverlayOrDetail = useUIStore(
    (s) =>
      Boolean(s.characterDetailId) ||
      Boolean(s.lorebookDetailId) ||
      Boolean(s.presetDetailId) ||
      Boolean(s.connectionDetailId) ||
      Boolean(s.agentDetailId) ||
      Boolean(s.toolDetailId) ||
      Boolean(s.personaDetailId) ||
      Boolean(s.regexDetailId) ||
      s.characterLibraryOpen ||
      s.botBrowserOpen ||
      (s.rightPanelOpen && !panelsBesidePage),
  );

  return !dekiOpen && !activeChatId && !hasOverlayOrDetail;
}
