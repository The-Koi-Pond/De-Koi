import {
  useDialogStore,
  type AlertDialogState,
  type AppDialogState,
  type ConfirmDialogState,
  type ConfirmOptionDialogState,
  type PromptDialogState,
} from "../stores/dialog.store";

export interface ConfirmDialogWithOptionResult {
  confirmed: boolean;
  optionChecked: boolean;
}

interface PendingDialog {
  resolve: (value: unknown) => void;
  dismissValue: unknown;
}

let pendingDialog: PendingDialog | null = null;

function takePendingDialog(): PendingDialog | null {
  const active = pendingDialog;
  pendingDialog = null;
  return active;
}

export function resolveActiveDialog(value: unknown): void {
  const active = takePendingDialog();
  useDialogStore.getState().closeDialog();
  active?.resolve(value);
}

export function dismissActiveDialog(): void {
  const active = takePendingDialog();
  useDialogStore.getState().closeDialog();
  if (active) {
    active.resolve(active.dismissValue);
  }
}

function openDialog<T>(dialog: AppDialogState, dismissValue: T): Promise<T> {
  const previous = takePendingDialog();
  if (previous) {
    previous.resolve(previous.dismissValue);
  }

  return new Promise<T>((resolve) => {
    pendingDialog = {
      resolve: resolve as (value: unknown) => void,
      dismissValue,
    };
    useDialogStore.getState().openDialog(dialog);
  });
}

export function showAlertDialog(options: Omit<AlertDialogState, "kind">): Promise<void> {
  return openDialog<void>({ kind: "alert", ...options }, undefined);
}

export function showConfirmDialog(options: Omit<ConfirmDialogState, "kind">): Promise<boolean> {
  return openDialog<boolean>({ kind: "confirm", ...options }, false);
}

export function showConfirmDialogWithOption(
  options: Omit<ConfirmOptionDialogState, "kind">,
): Promise<ConfirmDialogWithOptionResult> {
  return openDialog<ConfirmDialogWithOptionResult>(
    { kind: "confirm-option", ...options },
    { confirmed: false, optionChecked: false },
  );
}

export function showPromptDialog(options: Omit<PromptDialogState, "kind">): Promise<string | null> {
  return openDialog<string | null>({ kind: "prompt", ...options }, null);
}
