import { deepEqual, equal, ok } from "node:assert/strict";
import { after, test } from "node:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { GamepadButtonClaim, PendingInput } from "../src/host-state.ts";
import { createSessionTextPrompt } from "../src/text-prompt.ts";

GlobalRegistrator.register();
after(() => GlobalRegistrator.unregister());

const A = 0;
const B = 1;

function fixture() {
  let waiting: { modalId: number; question: string } | null = { modalId: 1, question: "Save name" };
  let claim: GamepadButtonClaim | undefined;
  const answers: string[] = [];
  const viewport = document.createElement("div");
  document.body.append(viewport);
  const prompt = createSessionTextPrompt(
    viewport,
    { tick: () => 0, engine: { activeTextPrompt: () => waiting, gamepadPolicy: () => ({ enabled: true }) } },
    ({ event }: PendingInput) => { if (event.kind === "key" && event.down) answers.push(`text ${event.char ?? ""}`); },
    (action, down, modalId) => { if (down) answers.push(`${action} ${modalId}`); },
    { claimGamepadButtons: (given) => { claim = given; } },
  );
  ok(claim);
  return {
    prompt, viewport, press: claim.press,
    wait: (modalId: number) => { waiting = { modalId, question: "Next" }; },
    type: (text: string) => { viewport.querySelector("input")!.value = text; },
    button: (name: string) => [...viewport.querySelectorAll("button")].find((entry) => entry.textContent === name)!,
    taken: () => answers.splice(0),
  };
}

test("a prompt is answered once, however often it is confirmed or cancelled before the game closes it (#5325)", () => {
  const { prompt, press, wait, type, button, taken } = fixture();
  press(A);
  deepEqual(taken(), [], "nothing is answered before the field is drawn");
  prompt.update();
  type("one");
  press(A);
  press(A);
  press(B);
  button("OK").click();
  button("Cancel").click();
  deepEqual(taken(), ["text one"]);

  wait(2);
  prompt.update();
  press(B);
  press(B);
  press(A);
  deepEqual(taken(), ["cancel 2"], "the next prompt has its own answer");
  prompt.close();
});

test("the field of an earlier prompt never answers the next one (#5325)", () => {
  const { prompt, viewport, press, wait, type, taken } = fixture();
  prompt.update();
  type("one");
  wait(2);
  press(A);
  press(B);
  deepEqual(taken(), [], "the first prompt's field is still drawn");
  prompt.update();
  equal(viewport.querySelector("input")!.value, "");
  type("two");
  press(A);
  deepEqual(taken(), ["text two"]);
  prompt.close();
});
