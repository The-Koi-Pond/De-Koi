// The UI store saves to localStorage on a short delay. Anything that is about to lose localStorage
// (a test environment being torn down) flushes the waiting save first instead of leaving a timer behind.
// Full privacy wipes cancel pending saves instead so cleared browser storage is not rewritten afterward.
const flushes = new Set<() => void>();
const cancels = new Set<() => void>();

export function trackPendingUiStorageFlush(flush: () => void, cancel?: () => void): void {
  flushes.add(flush);
  if (cancel) cancels.add(cancel);
}

export function flushPendingUiStorageWrites(): void {
  for (const flush of flushes) flush();
}

export function cancelPendingUiStorageWrites(): void {
  for (const cancel of cancels) cancel();
}
