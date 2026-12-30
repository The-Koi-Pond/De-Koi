export function getFiniteNumberInputValue(
  value: number,
  fallback: number,
  options: { min?: number; max?: number } = {},
): number {
  if (!Number.isFinite(value)) return fallback;
  let next = value;
  if (options.min !== undefined) next = Math.max(options.min, next);
  if (options.max !== undefined) next = Math.min(options.max, next);
  return next;
}
