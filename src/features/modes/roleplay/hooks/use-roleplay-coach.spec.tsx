import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import type { CoachAdvice } from "../../../../engine/modes/roleplay/coach/coach-prompt";

const ask = vi.hoisted(() => vi.fn());
vi.mock("../../../../shared/api/roleplay-coach-api", () => ({ roleplayCoachApi: { ask } }));

import { useRoleplayCoach } from "./use-roleplay-coach";

const advice: CoachAdvice = {
  verdict: "rut",
  whatISee: "You agree to everything.",
  askYourself: "What do you want?",
  tieItBack: null,
  tryNext: "Refuse one thing.",
};

it("drops a pending card when the chat changes", async () => {
  let resolve: (value: CoachAdvice) => void = () => {};
  ask.mockImplementationOnce(() => new Promise<CoachAdvice>((done) => (resolve = done)));
  let coach: ReturnType<typeof useRoleplayCoach> | null = null;
  function Probe({ chatId }: { chatId: string }) {
    coach = useRoleplayCoach(chatId);
    return null;
  }
  const root = createRoot(document.createElement("div"));

  act(() => root.render(<Probe chatId="a" />));
  act(() => coach!.ask("I nod."));
  expect(coach!.state.status).toBe("loading");
  expect(ask).toHaveBeenCalledWith("a", { draft: "I nod.", previous: null }, expect.any(AbortSignal));
  const signal = ask.mock.calls[0]![2] as AbortSignal;

  act(() => root.render(<Probe chatId="b" />));
  expect(signal.aborted).toBe(true);
  expect(coach!.state.status).toBe("idle");

  await act(async () => resolve(advice));
  expect(coach!.state.status).toBe("idle");

  act(() => root.render(<Probe chatId="a" />));
  expect(coach!.state.status).toBe("idle");
  act(() => root.unmount());
});

it("passes the shown card as the previous one for another angle", async () => {
  ask.mockResolvedValueOnce(advice).mockResolvedValueOnce({ ...advice, tryNext: "Hide something." });
  let coach: ReturnType<typeof useRoleplayCoach> | null = null;
  function Probe() {
    coach = useRoleplayCoach("a");
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(<Probe />));

  await act(async () => coach!.ask("draft"));
  expect(coach!.state).toEqual({ status: "ready", advice });
  await act(async () => coach!.another());

  expect(ask).toHaveBeenLastCalledWith("a", { draft: "draft", previous: advice }, expect.any(AbortSignal));
  expect(coach!.state).toMatchObject({ status: "ready", advice: { tryNext: "Hide something." } });
  act(() => root.unmount());
});
