import { Suspense, lazy, useMemo, type RefObject } from "react";
import type { WorldTickOffer } from "../../../../../engine/contracts/types/roleplay-world-tick";
import { readCoachBrief } from "../../../../../engine/modes/roleplay/coach/coach-prompt";
import { ChatInput, type CharacterMap, type PeekPromptOptions } from "../../../shared/chat-ui/index";
import { ConcludedSceneCard } from "../../../shared/scene-ui/ConcludedSceneCard";
import { EndSceneBar } from "../../../shared/scene-ui/EndSceneBar";
import { EncounterLauncher } from "../../encounter/components/EncounterLauncher";
import { useRoleplayCoach } from "../../hooks/use-roleplay-coach";
import { useRoleplayFleshOut } from "../../hooks/use-roleplay-flesh-out";
import { RoleplayCoachButton, RoleplayCoachCard } from "../RoleplayCoachCard";
import { RoleplayFleshOutButton } from "../RoleplayFleshOutButton";
import { RoleplaySceneSoundBar } from "../RoleplaySceneSoundBar";
import type { RoleplaySceneControls } from "./roleplay-surface-types";

const RoleplayWorldTickOfferBar = lazy(async () => {
  const module = await import("../RoleplayWorldTickOfferBar");
  return { default: module.RoleplayWorldTickOfferBar };
});

export interface RoleplayInputChromeProps {
  inputChromeRef: RefObject<HTMLDivElement | null>;
  activeChatId: string;
  hasChat: boolean;
  chatMeta: Record<string, unknown>;
  isRoleplay: boolean;
  isConcludedScene: boolean;
  isStreaming: boolean;
  encountersEnabled: boolean;
  worldTickOffer: WorldTickOffer | null;
  worldTickOpen: boolean;
  onOpenWorldTick: () => void;
  onOpenEncounterSetup: () => void;
  sceneControls?: RoleplaySceneControls;
  chatCharIds: string[];
  characterMap: CharacterMap;
  characterNames: string[];
  groupChatMode?: string;
  onExpressionChange: (
    characterId: string,
    expression: string,
    options?: { immediate?: boolean },
  ) => void | Promise<void>;
  onPeekPrompt: (options?: PeekPromptOptions) => void;
}

export function RoleplayInputChrome({
  inputChromeRef,
  activeChatId,
  hasChat,
  chatMeta,
  isRoleplay,
  isConcludedScene,
  isStreaming,
  encountersEnabled,
  worldTickOffer,
  worldTickOpen,
  onOpenWorldTick,
  onOpenEncounterSetup,
  sceneControls,
  chatCharIds,
  characterMap,
  characterNames,
  groupChatMode,
  onExpressionChange,
  onPeekPrompt,
}: RoleplayInputChromeProps) {
  const coach = useRoleplayCoach(isRoleplay && hasChat ? activeChatId : null);
  const fleshOut = useRoleplayFleshOut(isRoleplay && hasChat ? activeChatId : null);
  const coachBrief = useMemo(() => readCoachBrief(chatMeta), [chatMeta]);

  const chatCharacters = useMemo(
    () =>
      chatCharIds.flatMap((id) => {
        const entry = characterMap.get(id);
        if (!entry) return [];
        return [
          {
            id,
            name: entry.name,
            avatarUrl: entry.avatarUrl ?? null,
            avatarCrop: entry.avatarCrop ?? null,
          },
        ];
      }),
    [characterMap, chatCharIds],
  );

  const groupResponseOrder =
    chatCharIds.length > 1 && groupChatMode === "individual" && typeof chatMeta.groupResponseOrder === "string"
      ? chatMeta.groupResponseOrder
      : undefined;

  const sceneDescription = typeof chatMeta.sceneDescription === "string" ? chatMeta.sceneDescription : "";

  return (
    <div
      ref={inputChromeRef}
      style={{
        paddingLeft: "var(--tracker-chat-avoid-left, 0px)",
        paddingRight: "var(--tracker-chat-avoid-right, 0px)",
      }}
      className="pointer-events-none absolute inset-x-0 bottom-0 z-30 min-w-0"
    >
      <div className="pointer-events-auto mx-auto w-full max-w-4xl px-3 pb-2">
        <RoleplaySceneSoundBar />

        {hasChat && worldTickOffer && !worldTickOpen && (
          <Suspense fallback={null}>
            <RoleplayWorldTickOfferBar chatId={activeChatId} offer={worldTickOffer} onOpen={onOpenWorldTick} />
          </Suspense>
        )}

        {encountersEnabled && !isConcludedScene && <EncounterLauncher onStart={onOpenEncounterSetup} />}

        {sceneControls && chatMeta.sceneStatus === "active" && (
          <EndSceneBar
            onBackToOrigin={sceneControls.onBackToOrigin}
            onConclude={sceneControls.onConclude}
            onDiscard={sceneControls.onDiscard}
            onConvert={sceneControls.onConvert}
            isStreaming={isStreaming}
            isForking={sceneControls.isForking}
          />
        )}

        {sceneControls && isConcludedScene && (
          <ConcludedSceneCard
            description={sceneDescription}
            onBackToOrigin={sceneControls.onBackToOrigin}
            onReopen={sceneControls.onReopen}
          />
        )}

        {!isConcludedScene && (
          <ChatInput
            mode="roleplay"
            characterNames={characterNames}
            chatCharacters={chatCharacters}
            groupResponseOrder={groupResponseOrder}
            onExpressionChange={onExpressionChange}
            onPeekPrompt={onPeekPrompt}
            renderAboveInput={
              isRoleplay
                ? (getDraft) => (
                    <RoleplayCoachCard
                      state={coach.state}
                      brief={coachBrief}
                      savingBrief={coach.savingBrief}
                      onAnother={() => coach.another(getDraft())}
                      onRetry={() => coach.retry(getDraft())}
                      onClose={coach.close}
                      onSaveBrief={(brief) => coach.saveBrief(brief, getDraft)}
                    />
                  )
                : undefined
            }
            renderInputAction={
              isRoleplay
                ? (getDraft, setDraft) => (
                    <>
                      <RoleplayFleshOutButton
                        busy={fleshOut.busy}
                        onClick={() => fleshOut.fleshOut(getDraft, setDraft)}
                      />
                      <RoleplayCoachButton
                        busy={coach.state.status === "loading"}
                        onClick={() => coach.ask(getDraft())}
                      />
                    </>
                  )
                : undefined
            }
          />
        )}
      </div>
    </div>
  );
}
