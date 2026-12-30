export const TEMPERATURE_UNITS = ["celsius", "fahrenheit"] as const;

export type TemperatureUnit = (typeof TEMPERATURE_UNITS)[number];

export function normalizeTemperatureUnit(value: unknown): TemperatureUnit {
  return value === "fahrenheit" ? "fahrenheit" : "celsius";
}
