// The boxes of a document edited one property at a time (#5386): each refused box says its own reason, and text goes
// with the property it was typed for.
import { after, afterEach, before, test } from "node:test";
import { equal } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { createPendingEdits } from "@tk-reawakened/editor-model";
import type * as Preact from "preact";
import type * as Properties from "../dist/property-fields.js";

let preact: typeof Preact;
let properties: typeof Properties;
let act: (work: () => void | Promise<void>) => Promise<void>;
before(async () => {
  GlobalRegistrator.register();
  preact = await import("preact");
  ({ act } = await import("preact/test-utils") as unknown as { act: typeof act });
  properties = await import("../dist/property-fields.js");
});
after(() => GlobalRegistrator.unregister());
afterEach(() => { document.body.replaceChildren(); });

/** A form over a record of names; the document refuses any name in `refuses` with its reason. */
async function form(stored: Record<string, string>, refuses: Record<string, string> = {}) {
  const { h, render } = preact;
  const root = document.body.appendChild(document.createElement("div"));
  const pendingEdits = createPendingEdits();
  const View = () => {
    const fields = properties.usePropertyFields({
      pendingEdits, readOnly: false, noun: "a name",
      stored: (key) => stored[key] ?? null,
      problem: () => null,
      send: async (key, value) => {
        if (refuses[String(value)] !== undefined) return refuses[String(value)]!;
        stored[key] = String(value);
        return null;
      },
    });
    return h("form", fields.events, Object.keys(stored).map((key) => fields.field(key, key, stored[key]!, false)));
  };
  const draw = (): Promise<void> => act(() => render(h(View, {}), root));
  await draw();
  const box = (key: string): HTMLInputElement => root.querySelector<HTMLInputElement>(`input[aria-label="${key}"]`)!;
  return {
    draw, box,
    reason: (key: string): string | null => box(key).closest(".tkr-property-field")!.querySelector("[role='alert']")?.textContent ?? null,
    leave: async (key: string, text: string): Promise<void> => {
      await act(() => {
        box(key).focus();
        box(key).value = text;
        box(key).dispatchEvent(new Event("input", { bubbles: true }));
        box(key).dispatchEvent(new Event("change", { bubbles: true }));
      });
      await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
    },
  };
}

test("two refused boxes each show their own reason (#5386)", async () => {
  const made = await form({ first: "a", second: "b" }, { one: "No ones.", two: "No twos." });
  await made.leave("first", "one");
  await made.leave("second", "two");
  equal(made.reason("first"), "No ones.");
  equal(made.reason("second"), "No twos.");
});

test("text the document refused goes with the property it was typed for, and is not back with the next one (#5386)", async () => {
  const stored: Record<string, string> = { kept: "k", colour: "a" };
  const made = await form(stored, { bad: "Not a colour." });
  await made.leave("colour", "bad");
  equal(made.reason("colour"), "Not a colour.");
  delete stored["colour"];
  await made.draw();
  stored["colour"] = "a";
  await made.draw();
  equal(made.box("colour").value, "a");
  equal(made.reason("colour"), null);
});
