import { equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { applyNativeArtworkSourceTextCommand } from "../src/native-artwork-source-text-command.ts";
import { vscodeCapabilities } from "../src/capabilities.ts";

const SOURCE = "contract: artwork-source\nversion: 1.0.0-pre.1\ncanvas: [1, 1]\nlayers: [{id: ink, name: Ink, visible: true, opacity: 255}]\nregions: []\nframes: [{id: still, name: Still, durationMs: 100, cels: [], regions: [], recipe: null, overrides: []}]\nretired: {layers: [], frames: [], regions: []}\n";
test("the VS Code host does not advertise browser-only artwork recipe authoring", () => {
  equal(vscodeCapabilities(false).includes("artworkSourceRecipeEditing"), false);
  equal(vscodeCapabilities(true).includes("artworkSourceRecipeEditing"), false);
});


test("the production native artwork receiver applies manifest edits and rejects pixel commands before WorkspaceEdit", async () => {
  let currentText = SOURCE;
  let version = 7;
  let workspaceEdits = 0;
  const receive = (command: unknown) => applyNativeArtworkSourceTextCommand(command, {
    sourcePath: "Art/test.tkrart",
    artworkSource: true,
    currentText,
    version: () => version,
    applyTextEdit: async (before, after) => {
      equal(before, currentText);
      workspaceEdits += 1;
      currentText = after;
      version += 1;
      return "applied";
    },
  });

  const manifest = await receive({ type: "set-artwork-source-property", collection: "layers", recordId: "ink", property: "name", value: "Ink 2" });
  ok(manifest.ok);
  equal(manifest.editId, "native-text-8");
  ok(currentText.includes('name: "Ink 2"'));
  equal(workspaceEdits, 1);
  const acceptedManifestText = currentText;

  const rawPixel = await receive({ type: "artwork-source-pixel-delta", delta: { frameId: "still", layerId: "ink", spans: [] } });
  ok(!rawPixel.ok);
  const forgedPixel = await receive({ type: "artwork-source-pixel-layer", insertion: { text: "forged" } });
  ok(!forgedPixel.ok);
  const forgedManifestProperty = await receive({ type: "set-artwork-source-property", collection: "layers", recordId: "ink", property: "pixel", value: "rgba" });
  ok(!forgedManifestProperty.ok);
  equal(workspaceEdits, 1, "rejected commands never reach VS Code's text-edit callback");
  equal(currentText, acceptedManifestText);
});
test("the VS Code native receiver rejects recipe and override commands", async () => {
  let workspaceEdits = 0;
  const currentText = SOURCE.replace("1.0.0-pre.1", "1.0.0-pre.2");
  const receive = (command: unknown) => applyNativeArtworkSourceTextCommand(command, {
    sourcePath: "Art/test.tkrart",
    artworkSource: true,
    currentText,
    version: () => 1,
    applyTextEdit: async () => {
      workspaceEdits += 1;
      return "applied";
    },
  });

  const recipe = await receive({
    type: "set-artwork-source-recipe",
    frameId: "still",
    recipe: {
      inputs: [{
        sample: { file: "Art/palette.png", rect: [0, 0, 1, 1] },
        offset: [0, 0],
        transform: { flipX: false, quarterTurns: 0 },
        recolour: null,
      }],
    },
  });
  ok(!recipe.ok, "VS Code rejects recipe commands at the host boundary");
  equal(recipe.rejection.reason, "read-only");
  equal(recipe.rejection.message, "Recipe and local override editing is only available in the browser editor.");

  const overrides = await receive({
    type: "set-artwork-source-overrides",
    frameId: "still",
    overrides: [{ rect: [0, 0, 1, 1], recolour: [{ from: [1, 2, 3], to: [4, 5, 6] }] }],
  });
  ok(!overrides.ok, "VS Code rejects local override commands at the host boundary");
  equal(overrides.rejection.reason, "read-only");
  equal(overrides.rejection.message, "Recipe and local override editing is only available in the browser editor.");
  const combined = await receive({
    type: "set-artwork-source-recipe-and-overrides",
    frameId: "still",
    overrides: [{ rect: [0, 0, 1, 1], recolour: [{ from: [1, 2, 3], to: [4, 5, 6] }] }],
  });
  ok(!combined.ok, "VS Code rejects a combined override edit at the host boundary");
  equal(combined.rejection.reason, "read-only");
  equal(combined.rejection.message, "Recipe and local override editing is only available in the browser editor.");
  equal(workspaceEdits, 0, "rejected commands never reach VS Code's text-edit callback");
});
