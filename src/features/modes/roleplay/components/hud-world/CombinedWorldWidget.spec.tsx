import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CombinedWorldWidget } from "./CombinedWorldWidget";

function makeProps(overrides: Partial<Parameters<typeof CombinedWorldWidget>[0]> = {}) {
  return {
    location: "Silver Harbor",
    date: "2026-04-15",
    time: "3:30 PM",
    weather: "Thunderstorm",
    temperature: "22°C",
    trackerTemperatureUnit: "celsius" as const,
    onSaveLocation: vi.fn(),
    onSaveDate: vi.fn(),
    onSaveTime: vi.fn(),
    onSaveWeather: vi.fn(),
    onSaveTemperature: vi.fn(),
    layout: "top" as const,
    onRerunSingleTracker: vi.fn(),
    isTrackerRetryBusy: false,
    ...overrides,
  };
}

async function flushLazyPanel() {
  for (let i = 0; i < 20; i += 1) {
    if (document.body.textContent?.includes("World State")) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
}

describe("CombinedWorldWidget", () => {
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

  it("renders the compact trigger with pin, parsed calendar day, clock hands, weather emoji, thermometer, and numeric temperature", () => {
    act(() => {
      root = createRoot(container!);
      root.render(<CombinedWorldWidget {...makeProps()} />);
    });

    const trigger = container!.querySelector('button[title="World State"]') as HTMLButtonElement | null;
    expect(trigger).not.toBeNull();
    expect(trigger!.type).toBe("button");

    const pin = trigger!.querySelector("svg.lucide-map-pin");
    expect(pin).not.toBeNull();
    expect(pin!.getAttribute("class")).toContain("text-blue-400");

    const calendarSvg = trigger!.querySelector('svg[data-world-icon="calendar"]');
    expect(calendarSvg).not.toBeNull();
    expect(calendarSvg!.querySelector("text")?.textContent).toBe("15");

    const clockSvg = trigger!.querySelector('svg[data-world-icon="clock"]');
    expect(clockSvg).not.toBeNull();
    const hourHand = clockSvg!.querySelector('line[data-clock-hand="hour"]');
    const minuteHand = clockSvg!.querySelector('line[data-clock-hand="minute"]');
    expect(hourHand?.getAttribute("transform")).toBe("rotate(105 12 12)");
    expect(minuteHand?.getAttribute("transform")).toBe("rotate(180 12 12)");

    expect(trigger!.textContent).toContain("⛈️");

    const thermometerSvg = trigger!.querySelector('svg[data-world-icon="thermometer"]');
    expect(thermometerSvg).not.toBeNull();
    expect(thermometerSvg!.getAttribute("class") ?? "").not.toContain("opacity-45");

    expect(trigger!.textContent).toContain("22°C");
  });

  it("converts numeric temperature display when fahrenheit unit is selected", () => {
    act(() => {
      root = createRoot(container!);
      root.render(
        <CombinedWorldWidget {...makeProps({ temperature: "20°C", trackerTemperatureUnit: "fahrenheit" })} />,
      );
    });

    const trigger = container!.querySelector('button[title="World State"]');
    expect(trigger?.textContent).toContain("68°F");
  });

  it("renders safe fallback visuals for empty or unparseable world values without crashing", () => {
    act(() => {
      root = createRoot(container!);
      root.render(
        <CombinedWorldWidget
          {...makeProps({
            location: "",
            date: "not a calendar date",
            time: "sometime later",
            weather: "",
            temperature: "unknown",
          })}
        />,
      );
    });

    const trigger = container!.querySelector('button[title="World State"]') as HTMLButtonElement | null;
    expect(trigger).not.toBeNull();

    const calendarSvg = trigger!.querySelector('svg[data-world-icon="calendar"]');
    expect(calendarSvg).not.toBeNull();
    expect(calendarSvg!.querySelector("text")).toBeNull();

    const clockSvg = trigger!.querySelector('svg[data-world-icon="clock"]');
    const hourHand = clockSvg!.querySelector('line[data-clock-hand="hour"]');
    const minuteHand = clockSvg!.querySelector('line[data-clock-hand="minute"]');
    expect(hourHand?.getAttribute("transform")).toBe("rotate(7.5 12 12)");
    expect(minuteHand?.getAttribute("transform")).toBe("rotate(90 12 12)");

    expect(trigger!.textContent).toContain("🌤️");

    const thermometerSvg = trigger!.querySelector('svg[data-world-icon="thermometer"]');
    expect(thermometerSvg).not.toBeNull();
    expect(thermometerSvg!.getAttribute("class") ?? "").toContain("opacity-45");
    expect(trigger!.textContent).not.toContain("°");
    expect(trigger!.textContent).not.toContain("unknown");
  });

  it("keeps the thermometer undimmed for keyword temperature hints while omitting numeric text", () => {
    act(() => {
      root = createRoot(container!);
      root.render(<CombinedWorldWidget {...makeProps({ temperature: "freezing" })} />);
    });

    const trigger = container!.querySelector('button[title="World State"]') as HTMLButtonElement;
    const thermometerSvg = trigger.querySelector('svg[data-world-icon="thermometer"]');
    expect(thermometerSvg).not.toBeNull();
    expect(thermometerSvg!.getAttribute("class") ?? "").not.toContain("opacity-45");
    expect(trigger.textContent).not.toContain("°");
    expect(trigger.textContent).not.toContain("freezing");
  });

  it("opens the lazy-loaded World State panel, wires all 5 editable rows, refreshes world-state, and closes", async () => {
    const props = makeProps();
    act(() => {
      root = createRoot(container!);
      root.render(<CombinedWorldWidget {...props} />);
    });

    const trigger = container!.querySelector('button[title="World State"]') as HTMLButtonElement;
    act(() => {
      trigger.click();
    });
    await flushLazyPanel();

    expect(document.body.textContent).toContain("World State");

    const refreshButton = document.body.querySelector('button[aria-label^="Re-run"]') as HTMLButtonElement | null;
    expect(refreshButton).not.toBeNull();
    act(() => {
      refreshButton!.click();
    });
    expect(props.onRerunSingleTracker).toHaveBeenCalledWith("world-state");

    const rowChecks: Array<{
      label: string;
      nextValue: string;
      callback: (value: string) => void;
    }> = [
      { label: "location", nextValue: "Iron Keep", callback: props.onSaveLocation },
      { label: "date", nextValue: "2026-04-16", callback: props.onSaveDate },
      { label: "time", nextValue: "5:00 PM", callback: props.onSaveTime },
      { label: "weather", nextValue: "Clear skies", callback: props.onSaveWeather },
      { label: "temperature", nextValue: "18°C", callback: props.onSaveTemperature },
    ];

    const labelsInOrder = Array.from(document.body.querySelectorAll("button[aria-label^='Edit ']")).map((el) =>
      el.getAttribute("aria-label"),
    );
    expect(labelsInOrder).toEqual(["Edit location", "Edit date", "Edit time", "Edit weather", "Edit temperature"]);

    for (const row of rowChecks) {
      const editBtn = document.body.querySelector(`button[aria-label="Edit ${row.label}"]`) as HTMLButtonElement;
      expect(editBtn).not.toBeNull();
      act(() => {
        editBtn.click();
      });

      const input = document.body.querySelector(
        `input[placeholder="${row.label[0]!.toUpperCase()}${row.label.slice(1)}"]`,
      ) as HTMLInputElement | null;
      expect(input).not.toBeNull();

      act(() => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        setter?.call(input, row.nextValue);
        input!.dispatchEvent(new Event("input", { bubbles: true }));
      });
      act(() => {
        input!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      });

      expect(row.callback).toHaveBeenCalledWith(row.nextValue);
    }

    const closeButton = document.body.querySelector('button[aria-label="Close"]') as HTMLButtonElement | null;
    expect(closeButton).not.toBeNull();
    expect(closeButton!.type).toBe("button");
    expect(closeButton!.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");

    act(() => {
      closeButton!.click();
    });
    expect(document.body.querySelector('button[aria-label="Close"]')).toBeNull();
  });

  it("exposes aria-label and toggles aria-expanded on the trigger button", async () => {
    act(() => {
      root = createRoot(container!);
      root.render(<CombinedWorldWidget {...makeProps()} />);
    });

    const trigger = container!.querySelector('button[aria-label="World State"]') as HTMLButtonElement | null;
    expect(trigger).not.toBeNull();
    expect(trigger!.getAttribute("aria-expanded")).toBe("false");

    act(() => {
      trigger!.click();
    });
    await flushLazyPanel();
    expect(trigger!.getAttribute("aria-expanded")).toBe("true");

    const closeButton = document.body.querySelector('button[aria-label="Close"]') as HTMLButtonElement;
    act(() => {
      closeButton.click();
    });
    expect(trigger!.getAttribute("aria-expanded")).toBe("false");
  });

  it("produces no NaN or Infinity SVG attributes for extreme, whitespace, HTML-like, or weird date/time inputs", () => {
    const cases: Array<Partial<Parameters<typeof CombinedWorldWidget>[0]>> = [
      { temperature: "-999°C", date: "Feb 30", time: "25:99" },
      { temperature: "99999°F", trackerTemperatureUnit: "fahrenheit", date: "   ", time: "   " },
      { location: "   ", weather: "   ", temperature: "   " },
      {
        location: "<script>alert(1)</script>",
        date: "<b>2026-04-15</b>",
        time: "<img src=x>",
        weather: "<i>storm</i>",
        temperature: "<span>NaN</span>",
      },
    ];

    root = createRoot(container!);
    for (const overrides of cases) {
      act(() => {
        root!.render(<CombinedWorldWidget {...makeProps(overrides)} />);
      });

      const svgElements = container!.querySelectorAll("svg, svg *");
      expect(svgElements.length).toBeGreaterThan(0);
      for (const el of Array.from(svgElements)) {
        for (const attr of Array.from(el.attributes)) {
          expect(attr.value).not.toMatch(/NaN|Infinity/i);
        }
      }
      expect(container!.querySelector("script")).toBeNull();
    }
  });

  it("handles omitted onRerunSingleTracker and disabled busy refresh state in the panel", async () => {
    root = createRoot(container!);
    act(() => {
      root!.render(<CombinedWorldWidget {...makeProps({ onRerunSingleTracker: undefined })} />);
    });

    const trigger = container!.querySelector('button[aria-label="World State"]') as HTMLButtonElement;
    act(() => {
      trigger.click();
    });
    await flushLazyPanel();

    expect(document.body.querySelector('button[aria-label*="Re-run"]')).toBeNull();

    const onRerun = vi.fn();
    act(() => {
      root!.render(<CombinedWorldWidget {...makeProps({ onRerunSingleTracker: onRerun, isTrackerRetryBusy: true })} />);
    });

    const busyRefresh = document.body.querySelector('button[aria-label*="Re-run"]') as HTMLButtonElement | null;
    expect(busyRefresh).not.toBeNull();
    expect(busyRefresh!.disabled).toBe(true);
    act(() => {
      busyRefresh!.click();
    });
    expect(onRerun).not.toHaveBeenCalled();
  });
});
