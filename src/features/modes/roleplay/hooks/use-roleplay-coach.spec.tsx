import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { RoleplayCoachError } from "../../../../engine/modes/roleplay/coach/coach-service";

const ask = vi.hoisted(() => vi.fn());
const saveMetadata = vi.hoisted(() => vi.fn());
vi.mock("../../../../shared/api/roleplay-coach-api", () => ({ roleplayCoachApi: { ask } }));
vi.mock("../../../catalog/chats/index", () => ({
  useUpdateChatMetadata: () => ({ mutate: saveMetadata, isPending: false }),
}));

import { useRoleplayCoach } from "./use-roleplay-coach";

const note = "You agree to everything. Try refusing one thing.";
const answer = { verdict: "fix" as const, text: note };

function mount(chatId = "a") {
  let coach: ReturnType<typeof useRoleplayCoach> | null = null;
  function Probe({ id }: { id: string }) {
    coach = useRoleplayCoach(id);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(<Probe id={chatId} />));
  return {
    coach: () => coach!,
    switchTo: (id: string) => act(() => root.render(<Probe id={id} />)),
    unmount: () => act(() => root.unmount()),
  };
}

it("drops a pending note when the chat changes", async () => {
  let resolve: (value: typeof answer) => void = () => {};
  ask.mockImplementationOnce(() => new Promise<typeof answer>((done) => (resolve = done)));
  const view = mount("a");

  act(() => view.coach().ask("I nod."));
  expect(view.coach().state.status).toBe("loading");
  expect(ask).toHaveBeenCalledWith("a", { draft: "I nod.", previous: null }, expect.any(AbortSignal));
  const signal = ask.mock.calls[0]![2] as AbortSignal;

  view.switchTo("b");
  expect(signal.aborted).toBe(true);
  expect(view.coach().state.status).toBe("idle");

  await act(async () => resolve(answer));
  expect(view.coach().state.status).toBe("idle");

  view.switchTo("a");
  expect(view.coach().state.status).toBe("idle");
  view.unmount();
});

it("asks for another take on the message box's current text, passing the shown note", async () => {
  ask.mockResolvedValueOnce(answer).mockResolvedValueOnce({ verdict: null, text: "Hide something from Mara." });
  const view = mount();

  await act(async () => view.coach().ask("draft"));
  expect(view.coach().state).toEqual({ status: "ready", note, verdict: "fix" });
  // The draft was sent in the meantime, so the box is empty now.
  await act(async () => view.coach().another(""));

  expect(ask).toHaveBeenLastCalledWith("a", { draft: "", previous: note }, expect.any(AbortSignal));
  expect(view.coach().state).toEqual({ status: "ready", note: "Hide something from Mara.", verdict: null });
  view.unmount();
});

it("shows the coach's error and retries the same ask on the current text", async () => {
  ask
    .mockRejectedValueOnce(new RoleplayCoachError("invalid_output", "The coach didn't say anything. Try again."))
    .mockResolvedValueOnce(answer);
  const view = mount();

  await act(async () => view.coach().ask("draft"));
  expect(view.coach().state).toEqual({ status: "error", message: "The coach didn't say anything. Try again." });
  await act(async () => view.coach().retry("draft, edited"));

  expect(ask).toHaveBeenLastCalledWith("a", { draft: "draft, edited", previous: null }, expect.any(AbortSignal));
  expect(view.coach().state).toEqual({ status: "ready", note, verdict: "fix" });
  view.unmount();
});

it("saves the chat's brief and only then asks again", async () => {
  ask.mockResolvedValueOnce(answer);
  const view = mount();

  act(() => view.coach().saveBrief("  Critique like Hemingway.  ", () => "my draft"));

  expect(saveMetadata).toHaveBeenCalledWith(
    { id: "a", roleplayCoachBrief: "Critique like Hemingway." },
    expect.objectContaining({ onSuccess: expect.any(Function) }),
  );
  const callsBefore = ask.mock.calls.length;
  await act(async () => saveMetadata.mock.calls.at(-1)![1].onSuccess());
  expect(ask.mock.calls.length).toBe(callsBefore + 1);
  expect(ask).toHaveBeenLastCalledWith("a", { draft: "my draft", previous: null }, expect.any(AbortSignal));
  view.unmount();
});
