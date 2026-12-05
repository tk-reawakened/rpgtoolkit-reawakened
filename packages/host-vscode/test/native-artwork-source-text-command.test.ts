import { equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { applyNativeArtworkSourceTextCommand } from "../src/native-artwork-source-text-command.ts";

const SOURCE = "contract: artwork-source\nversion: 1.0.0-pre.1\ncanvas: [1, 1]\nlayers: [{id: ink, name: Ink, visible: true, opacity: 255}]\nregions: []\nframes: [{id: still, name: Still, durationMs: 100, cels: [], regions: [], recipe: null, overrides: []}]\nretired: {layers: [], frames: [], regions: []}\n";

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
