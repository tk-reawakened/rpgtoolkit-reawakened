import { deepEqual, equal, throws } from "node:assert/strict";
import { test } from "node:test";
import { selectMediaProjectionControl } from "../native-audio-proof.mjs";

test("advances the Android one-app screen-share consent before starting capture", () => {
  const hierarchy = `<hierarchy><node text="Next" content-desc="" bounds="[815,1334][975,1460]" /><node text="Start" content-desc="" bounds="[598,1334][794,1460]" /></hierarchy>`;
  deepEqual(selectMediaProjectionControl(hierarchy), { x: 895, y: 1397, label: "Next" });
});

test("selects a recognized Start control only after the Next step is absent", () => {
  const hierarchy = `<hierarchy><node text="Start now" content-desc="" bounds="[100,200][300,260]" /></hierarchy>`;
  deepEqual(selectMediaProjectionControl(hierarchy), { x: 200, y: 230, label: "Start now" });
  equal(selectMediaProjectionControl("<hierarchy><node text=\"Cancel\" /></hierarchy>"), null);
  throws(() => selectMediaProjectionControl(`<hierarchy><node text="Next" content-desc="" /></hierarchy>`), /no bounds/);
});
