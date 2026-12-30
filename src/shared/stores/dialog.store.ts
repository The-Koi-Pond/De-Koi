import { create } from "zustand";

type DialogTone = "default" | "destructive";

interface BaseDialogState {
  title?: string;
  message: string;
  confirmLabel?: string;
  tone?: DialogTone;
}

export type AlertDialogState = BaseDialogState & {
  kind: "alert";
};

export type ConfirmDialogState = BaseDialogState & {
  kind: "confirm";
  cancelLabel?: string;
};

export type ConfirmOptionDialogState = BaseDialogState & {
  kind: "confirm-option";
  cancelLabel?: string;
  optionLabel: string;
  optionDescription?: string;
  defaultChecked?: boolean;
};

export type PromptDialogState = BaseDialogState & {
  kind: "prompt";
  cancelLabel?: string;
  defaultValue?: string;
  placeholder?: string;
};

export type AppDialogState = AlertDialogState | ConfirmDialogState | ConfirmOptionDialogState | PromptDialogState;

interface DialogStoreState {
  dialog: AppDialogState | null;
  openDialog: (dialog: AppDialogState) => void;
  closeDialog: () => void;
}

export const useDialogStore = create<DialogStoreState>()((set) => ({
  dialog: null,
  openDialog: (dialog) => set({ dialog }),
  closeDialog: () => set({ dialog: null }),
}));
