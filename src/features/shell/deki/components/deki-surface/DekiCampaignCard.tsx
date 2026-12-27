import { Compass } from "lucide-react";
import type { DekiEntryAction } from "../../../../../engine/deki/deki-entry";
import { CampaignBuildButton } from "../../../../modes/shared/chat-ui/index";
import { actionCardTitle } from "./deki-surface-helpers";

type CampaignAction = Extract<DekiEntryAction, { type: "start_campaign" }>;

type DekiCampaignCardProps = {
  action: CampaignAction;
};

export function DekiCampaignCard({ action }: DekiCampaignCardProps) {
  return (
    <div className="mb-3 ml-[4.5rem] mr-4 mt-2 rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-3 text-xs text-[var(--foreground)]">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-sky-500/10 text-sky-400">
          <Compass size="0.875rem" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{actionCardTitle(action)}</div>
          <div className="text-[0.6875rem] text-[var(--muted-foreground)]">
            De-Koi plans it and runs it as a Roleplay; you just play
          </div>
        </div>
      </div>
      <p className="mt-2 whitespace-pre-wrap leading-relaxed text-[var(--foreground)]/85">{action.campaign.ask}</p>
      <div className="mt-3">
        <CampaignBuildButton request={action.campaign} />
      </div>
    </div>
  );
}
