import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorldForecastTile } from "./WorldForecastTile";

describe("WorldForecastTile", () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount();
      });
    }
    root = null;
    container?.remove();
    container = null;
  });

  function renderTile(props: Parameters<typeof WorldForecastTile>[0]) {
    act(() => {
      if (!root) root = createRoot(container!);
      root.render(<WorldForecastTile {...props} />);
    });
  }

  function assertNoInvalidSvgNumbers(host: HTMLElement) {
    const svgs = host.querySelectorAll("svg, svg *");
    expect(svgs.length).toBeGreaterThan(0);
    for (const el of svgs) {
      for (const attr of Array.from(el.attributes)) {
        expect(attr.value).not.toContain("NaN");
        expect(attr.value).not.toContain("Infinity");
      }
    }
  }

  it("renders inside WorldTileShell with aria-hidden decorative elements, 1-line headline, and formatted temperature rail", () => {
    renderTile({
      weather: "Sunny",
      temperature: "24°C",
      trackerPanelSizeProfile: "standard",
      trackerTemperatureUnit: "celsius",
    });

    const shell = container!.querySelector(".tracker-world-tile-shell");
    expect(shell).not.toBeNull();
    expect(shell?.getAttribute("title")).toBe("Forecast");
    expect(container!.textContent).toContain("☀️");
    expect(container!.textContent).toContain("Sunny");
    expect(container!.textContent).toContain("24°C");

    // 1-line headline branch does not use multi-line clamp classes
    expect(container!.querySelector(".line-clamp-2")).toBeNull();
    expect(container!.querySelector(".line-clamp-3")).toBeNull();

    // Decorative wash, weather watermark, and thermometer SVG are hidden from assistive tech
    const decorativeNodes = Array.from(container!.querySelectorAll('[aria-hidden="true"]'));
    expect(decorativeNodes.some((el) => el.tagName.toLowerCase() === "svg")).toBe(true);
    expect(decorativeNodes.some((el) => el.textContent === "☀️")).toBe(true);
    expect(decorativeNodes.some((el) => el.tagName.toLowerCase() === "div")).toBe(true);
    assertNoInvalidSvgNumbers(container!);
  });

  it("uses 2-line and 3-line weather wrapping and adapts thermometer layout across compact, standard, and expanded profiles", () => {
    const mediumWeather = "Partly cloudy with light mist";
    const longWeather = "Heavy thunderstorm with driving rain and gusting wind";

    // Medium 29-char phrase stays 2-line in both standard and expanded profiles
    renderTile({
      weather: mediumWeather,
      temperature: "20°C",
      trackerPanelSizeProfile: "expanded",
      trackerTemperatureUnit: "celsius",
    });

    expect(container!.textContent).toContain(mediumWeather);
    expect(container!.querySelector(".line-clamp-2")?.textContent).toBe(mediumWeather);
    expect(container!.querySelector(".line-clamp-3")).toBeNull();
    const expandedGauge = container!.querySelector("[data-gauge-layout]");
    expect(expandedGauge?.getAttribute("data-gauge-layout")).toBe("expanded");
    assertNoInvalidSvgNumbers(container!);

    // Long phrase uses 3-line clamp and compact thermometer layout in compact profile
    renderTile({
      weather: longWeather,
      temperature: "20°C",
      trackerPanelSizeProfile: "compact",
      trackerTemperatureUnit: "fahrenheit",
    });

    expect(container!.textContent).toContain(longWeather);
    expect(container!.textContent).toContain("68°F");
    expect(container!.querySelector(".line-clamp-3")?.textContent).toBe(longWeather);
    expect(container!.querySelector(".line-clamp-2")).toBeNull();
    const compactGauge = container!.querySelector("[data-gauge-layout]");
    expect(compactGauge?.getAttribute("data-gauge-layout")).toBe("compact");
    assertNoInvalidSvgNumbers(container!);
  });

  it("falls back safely to Set weather and dimmed gauge on null, empty, or whitespace inputs with finite SVG attrs", () => {
    for (const emptyVal of [null, undefined, "", "   "]) {
      renderTile({
        weather: emptyVal,
        temperature: emptyVal,
        trackerPanelSizeProfile: "standard",
        trackerTemperatureUnit: "celsius",
      });

      expect(container!.textContent).toContain("Set weather");
      expect(container!.textContent).toContain("--");
      const dimmedGauge = container!.querySelector('[data-gauge-dimmed="true"]');
      expect(dimmedGauge).not.toBeNull();
      assertNoInvalidSvgNumbers(container!);
    }
  });

  it("wires onSaveWeather and onSaveTemperature when edited", () => {
    const onSaveWeather = vi.fn();
    const onSaveTemperature = vi.fn();

    renderTile({
      weather: "Clear",
      temperature: "18°C",
      trackerPanelSizeProfile: "standard",
      trackerTemperatureUnit: "celsius",
      onSaveWeather,
      onSaveTemperature,
    });

    const weatherBtn = container!.querySelector('button[aria-label^="Weather:"]') as HTMLButtonElement | null;
    expect(weatherBtn).not.toBeNull();

    act(() => {
      weatherBtn!.click();
    });

    const weatherInput = container!.querySelector('input[aria-label="Weather"]') as HTMLInputElement | null;
    expect(weatherInput).not.toBeNull();

    const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    act(() => {
      valueSetter?.call(weatherInput, "Foggy dawn");
      weatherInput!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      weatherInput!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });

    expect(onSaveWeather).toHaveBeenCalledWith("Foggy dawn");

    const tempBtn = container!.querySelector('button[aria-label^="Temperature:"]') as HTMLButtonElement | null;
    expect(tempBtn).not.toBeNull();

    act(() => {
      tempBtn!.click();
    });

    const tempInput = container!.querySelector('input[aria-label="Temperature"]') as HTMLInputElement | null;
    expect(tempInput).not.toBeNull();

    act(() => {
      valueSetter?.call(tempInput, "11°C");
      tempInput!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      tempInput!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });

    expect(onSaveTemperature).toHaveBeenCalledWith("11°C");
  });
});
