import { describe, expect, it } from "vitest";
import type { TrackerState } from "../../../../../engine/contracts/types/tracker-state";
import {
  WORLD_FREEFORM_DATE_GRID_BASE_CLASS,
  WORLD_GRID_BASE_CLASS,
  getLocationPinColor,
  getTemperatureColor,
  getTemperatureGaugeDisplay,
  getTemperatureKeywordHint,
  getWeatherEmoji,
  getWorldAmbienceStyle,
  getWorldDashboardGridClass,
  getWorldDateDisplay,
  getWorldTimeDisplay,
  parseTemperatureValue,
} from "./world-helpers";

function makeTrackerState(overrides: Partial<TrackerState> = {}): TrackerState {
  return {
    id: "snap-1",
    chatId: "chat-1",
    messageId: "msg-1",
    swipeIndex: 0,
    date: null,
    time: null,
    location: null,
    weather: null,
    temperature: null,
    presentCharacters: [],
    recentEvents: [],
    playerStats: null,
    personaStats: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("world-helpers", () => {
  it("re-exports the 8 world-state display helpers", () => {
    expect(typeof getLocationPinColor).toBe("function");
    expect(typeof getTemperatureColor).toBe("function");
    expect(typeof getTemperatureGaugeDisplay).toBe("function");
    expect(typeof getTemperatureKeywordHint).toBe("function");
    expect(typeof getWeatherEmoji).toBe("function");
    expect(typeof getWorldDateDisplay).toBe("function");
    expect(typeof getWorldTimeDisplay).toBe("function");
    expect(typeof parseTemperatureValue).toBe("function");
  });

  it("exports distinct base grid classes for standard and freeform dates", () => {
    expect(WORLD_GRID_BASE_CLASS).toContain("grid-cols-");
    expect(WORLD_FREEFORM_DATE_GRID_BASE_CLASS).toContain("grid-cols-");
    expect(WORLD_FREEFORM_DATE_GRID_BASE_CLASS).not.toBe(WORLD_GRID_BASE_CLASS);
  });

  describe("getWorldDashboardGridClass", () => {
    it("selects balanced, location-heavy, and forecast-heavy classes for standard dates", () => {
      const balanced = getWorldDashboardGridClass("Clear", "20°C", "Harbor");
      const locationHeavy = getWorldDashboardGridClass(
        "Clear",
        "20°C",
        "Observatory Balcony Overlooking the Northern Archipelago",
      );
      const forecastHeavy = getWorldDashboardGridClass(
        "Torrential thunderstorms with gusting crosswinds",
        "14°C",
        "Inn",
      );

      expect(balanced).toContain("@min-[380px]:grid-cols-");
      expect(locationHeavy).toContain("@min-[380px]:grid-cols-");
      expect(forecastHeavy).toContain("@min-[380px]:grid-cols-");
      expect(new Set([balanced, locationHeavy, forecastHeavy]).size).toBe(3);
    });

    it("returns freeform-date variants when hasFreeformDate is true", () => {
      const standardBalanced = getWorldDashboardGridClass("Clear", "20°C", "Harbor");
      const freeformBalanced = getWorldDashboardGridClass("Clear", "20°C", "Harbor", { hasFreeformDate: true });
      const freeformLocation = getWorldDashboardGridClass(
        "Clear",
        "20°C",
        "Observatory Balcony Overlooking the Northern Archipelago",
        { hasFreeformDate: true },
      );
      const freeformForecast = getWorldDashboardGridClass(
        "Torrential thunderstorms with gusting crosswinds",
        "14°C",
        "Inn",
        { hasFreeformDate: true },
      );

      expect(freeformBalanced).not.toBe(standardBalanced);
      expect(new Set([freeformBalanced, freeformLocation, freeformForecast]).size).toBe(3);
    });

    it("handles null, undefined, empty, and ultra-long single-word inputs safely", () => {
      const emptyResult = getWorldDashboardGridClass(null, undefined, "");
      const balanced = getWorldDashboardGridClass("Mild", "20°C", "Hall");
      expect(emptyResult).toBe(balanced);

      const longWordLocation = getWorldDashboardGridClass("Clear", "20°C", "SupercalifragilisticexpialidociousKeep");
      const longWordForecast = getWorldDashboardGridClass("SupercalifragilisticexpialidociousStorm", "20°C", "Room");
      expect(longWordLocation).not.toBe(emptyResult);
      expect(longWordForecast).not.toBe(emptyResult);
      expect(longWordLocation).not.toBe(longWordForecast);
    });
  });

  describe("getWorldAmbienceStyle", () => {
    it("returns the theme default gradient when state is null or empty", () => {
      const nullStyle = getWorldAmbienceStyle(null);
      const emptyStyle = getWorldAmbienceStyle(makeTrackerState());

      expect(String(nullStyle.backgroundImage ?? nullStyle.background ?? "")).toContain("--primary");
      expect(emptyStyle).toEqual(nullStyle);
    });

    it("follows priority: rain/storm/thunder > snow/frost/<4C > fire/hot/>32C/desert > night > nature/water > indoor/urban > default", () => {
      const rain = getWorldAmbienceStyle(
        makeTrackerState({
          weather: "Thunderstorm and snow",
          temperature: "0°C",
          time: "Midnight",
          location: "Volcano",
        }),
      );
      const snowByWeather = getWorldAmbienceStyle(
        makeTrackerState({
          weather: "Blizzard frost",
          temperature: "38°C",
          time: "Midnight",
          location: "Desert",
        }),
      );
      const snowByTemp = getWorldAmbienceStyle(
        makeTrackerState({
          weather: "Clear",
          temperature: "2°C",
          time: "Midnight",
          location: "Desert",
        }),
      );
      const hotByWeather = getWorldAmbienceStyle(
        makeTrackerState({
          weather: "Sunny and hot",
          temperature: "20°C",
          time: "Midnight",
          location: "Forest",
        }),
      );
      const hotByTemp = getWorldAmbienceStyle(
        makeTrackerState({
          weather: "Cloudy",
          temperature: "35°C",
          time: "Night",
          location: "Forest",
        }),
      );
      const hotByLocation = getWorldAmbienceStyle(
        makeTrackerState({
          weather: "Clear",
          temperature: "24°C",
          time: "Night",
          location: "Obsidian Volcano Forge",
        }),
      );
      const night = getWorldAmbienceStyle(
        makeTrackerState({
          weather: "Clear",
          temperature: "18°C",
          time: "Dusk",
          location: "Emerald Forest",
        }),
      );
      const nature = getWorldAmbienceStyle(
        makeTrackerState({
          weather: "Calm",
          temperature: "18°C",
          time: "Noon",
          location: "Whispering Forest Lake",
        }),
      );
      const indoor = getWorldAmbienceStyle(
        makeTrackerState({
          weather: "Calm",
          temperature: "20°C",
          time: "Noon",
          location: "Grand Library Hall",
        }),
      );
      const fallback = getWorldAmbienceStyle(
        makeTrackerState({
          weather: "Calm",
          temperature: "20°C",
          time: "Noon",
          location: "Somewhere Else",
        }),
      );

      expect(snowByTemp).toEqual(snowByWeather);
      expect(hotByTemp).toEqual(hotByWeather);
      expect(hotByLocation).toEqual(hotByWeather);

      const distinctGradients = new Set([
        rain.backgroundImage,
        snowByWeather.backgroundImage,
        hotByWeather.backgroundImage,
        night.backgroundImage,
        nature.backgroundImage,
        indoor.backgroundImage,
        fallback.backgroundImage,
      ]);
      expect(distinctGradients.size).toBe(7);
    });

    it("handles Fahrenheit temperatures correctly for cold and hot thresholds", () => {
      const freezingF = getWorldAmbienceStyle(makeTrackerState({ temperature: "35°F" }));
      const freezingC = getWorldAmbienceStyle(makeTrackerState({ temperature: "2°C" }));
      const scorchingF = getWorldAmbienceStyle(makeTrackerState({ temperature: "95°F" }));
      const scorchingC = getWorldAmbienceStyle(makeTrackerState({ temperature: "35°C" }));

      expect(freezingF).toEqual(freezingC);
      expect(scorchingF).toEqual(scorchingC);
    });
  });
});
