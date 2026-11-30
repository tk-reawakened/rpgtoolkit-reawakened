// A registered .tkrart opens in the browser host's artwork source view instead of the unregistered-kind error (#2321).
import { equal, ok } from "node:assert/strict";
import { after, before, test } from "node:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type * as HostModule from "../src/index.ts";

let host: typeof HostModule;

before(async () => {
  // The editor UI reads browser globals when it loads, so register the DOM before importing the host.
  GlobalRegistrator.register();
  host = await import("../src/index.ts");
});
after(() => GlobalRegistrator.unregister());

const PATH = "Art/roof.tkrart";
const SOURCE = [
  "contract: artwork-source",
  "version: 1.0.0-pre.1",
  "canvas: [64, 32]",
  "layers:",
  "  - {id: shingles, name: Shingles, visible: true, opacity: 255}",
  "regions:",
  "  - {id: roof-west, name: West roof}",
  "frames:",
  "  - id: rest",
  "    name: Rest",
  "    durationMs: 200",
  "    cels:",
  "      - {layer: shingles, png: .tkr-artwork-pixels/1111111111111111111111111111111111111111111111111111111111111111.png, offset: [0, 0]}",
  "    regions:",
  "      - {region: roof-west, rect: [0, 0, 32, 32]}",
  "    recipe: null",
  "    overrides: []",
  "retired: {layers: [], frames: [], regions: []}",
  "",
].join("\n");

test("a registered .tkrart opens and mounts the artwork source view", async () => {
  const project = host.createSessionCopy(PATH, new TextEncoder().encode(SOURCE));
  const element = document.createElement("div");
  document.body.append(element);
  try {
    const opened = await host.openEditor(project, PATH, element);
    ok(opened.ok);
    equal(opened.document.kind, "artwork-source");
    equal(opened.document.identity.path, PATH);
    const view = element.querySelector("main.tkr-artwork-source-editor");
    ok(view);
    equal(view.getAttribute("aria-label"), "Native artwork source");
    ok(element.textContent?.includes("Frames (1)"));
    opened.view.dispose();
  } finally {
    element.remove();
  }
});
