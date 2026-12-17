import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";

const fleshOut = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ info: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock("../../../../shared/api/roleplay-flesh-out-api", () => ({ roleplayFleshOutApi: { fleshOut } }));
vi.mock("sonner", () => ({ toast }));

import { useRoleplayFleshOut } from "./use-roleplay-flesh-out";

const REPLY = "I kiss him slowly, fingers sliding into his hair.";

/** A stand-in for the message box: what's typed in it, and the getter/setter ChatInput hands over. */
function box(initial: string) {
  const state = { text: initial };
  return { state, get: () => state.text, set: vi.fn((text: string) => (state.text = text)) };
}

function mount(chatId = "a") {
  let hook: ReturnType<typeof useRoleplayFleshOut> | null = null;
  function Probe({ id }: { id: string }) {
    hook = useRoleplayFleshOut(id);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(<Probe id={chatId} />));
  return {
    hook: () => hook!,
    switchTo: (id: string) => act(() => root.render(<Probe id={id} />)),
    unmount: () => act(() => root.unmount()),
  };
}

beforeEach(() => {
  fleshOut.mockReset();
  for (const fn of Object.values(toast)) fn.mockReset();
});

it("puts the fuller reply in the box, and Undo brings the sketch back", async () => {
  fleshOut.mockResolvedValueOnce(REPLY);
  const view = mount();
  const draft = box("kiss him, pull his hair");

  await act(async () => view.hook().fleshOut(draft.get, draft.set));

  expect(fleshOut).toHaveBeenCalledWith("a", "kiss him, pull his hair", expect.any(AbortSignal));
  expect(draft.state.text).toBe(REPLY);
  const undo = toast.success.mock.calls[0]![1].action.onClick as () => void;
  act(() => undo());
  expect(draft.state.text).toBe("kiss him, pull his hair");
  view.unmount();
});

it("leaves the box alone when the player changed it while waiting", async () => {
  let resolve: (value: string) => void = () => {};
  fleshOut.mockImplementationOnce(() => new Promise<string>((done) => (resolve = done)));
  const view = mount();
  const draft = box("kiss him");

  act(() => view.hook().fleshOut(draft.get, draft.set));
  expect(view.hook().busy).toBe(true);
  draft.state.text = "kiss him, then bite his lip";
  await act(async () => resolve(REPLY));

  expect(draft.set).not.toHaveBeenCalled();
  expect(draft.state.text).toBe("kiss him, then bite his lip");
  expect(view.hook().busy).toBe(false);
  view.unmount();
});

it("Undo does nothing once the reply in the box has been edited", async () => {
  fleshOut.mockResolvedValueOnce(REPLY);
  const view = mount();
  const draft = box("kiss him");

  await act(async () => view.hook().fleshOut(draft.get, draft.set));
  draft.state.text = `${REPLY} And I mean it.`;
  act(() => (toast.success.mock.calls[0]![1].action.onClick as () => void)());

  expect(draft.state.text).toBe(`${REPLY} And I mean it.`);
  view.unmount();
});

it("asks for a sketch instead of calling the model on an empty box", () => {
  const view = mount();

  act(() => view.hook().fleshOut(() => "  ", vi.fn()));

  expect(fleshOut).not.toHaveBeenCalled();
  expect(toast.info).toHaveBeenCalledOnce();
  view.unmount();
});

it("drops a pending reply when the chat changes", async () => {
  let resolve: (value: string) => void = () => {};
  fleshOut.mockImplementationOnce(() => new Promise<string>((done) => (resolve = done)));
  const view = mount("a");
  const draft = box("kiss him");

  act(() => view.hook().fleshOut(draft.get, draft.set));
  const signal = fleshOut.mock.calls[0]![2] as AbortSignal;
  view.switchTo("b");
  expect(signal.aborted).toBe(true);
  expect(view.hook().busy).toBe(false);
  await act(async () => resolve(REPLY));

  expect(draft.set).not.toHaveBeenCalled();
  view.unmount();
});
