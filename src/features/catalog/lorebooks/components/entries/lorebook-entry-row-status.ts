import type { LorebookEntry } from "../../../../../engine/contracts/types/lorebook";

export type EntryStatus = "constant" | "selective" | "normal";

export function deriveStatus(entry: Pick<LorebookEntry, "constant" | "selective">): EntryStatus {
  if (entry.constant) return "constant";
  if (entry.selective) return "selective";
  return "normal";
}

export function statusToFlags(status: EntryStatus): { constant: boolean; selective: boolean } {
  return {
    constant: status === "constant",
    selective: status === "selective",
  };
}

export const STATUS_LABEL: Record<EntryStatus, string> = {
  constant: "Constant",
  selective: "Selective",
  normal: "Normal",
};

export const STATUS_DESCRIPTION: Record<EntryStatus, string> = {
  constant: "Always active — injected into every prompt regardless of keywords.",
  selective: "Selective — activates when primary and secondary keywords match.",
  normal: "Normal — activates when any primary keyword matches recent messages.",
};

export const STATUS_DOT_CLASS: Record<EntryStatus, string> = {
  constant: "bg-amber-400 rounded-[2px]",
  selective: "bg-violet-400 rotate-45 rounded-[1px]",
  normal: "bg-emerald-400 rounded-full",
};

export function getNextStatus(status: EntryStatus): EntryStatus {
  if (status === "normal") return "constant";
  if (status === "constant") return "selective";
  return "normal";
}
