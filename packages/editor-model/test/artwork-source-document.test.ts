import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { utf8Encode } from "@tk-reawakened/core";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { readArtworkSource, setArtworkSourceRecipe, setArtworkSourceRecipeAndOverrides } from "@tk-reawakened/native-data";
import { artworkSourceCodec, createDocumentIdentity, DOCUMENT_KINDS, kindForPath, openArtworkSourceDocument } from "../src/index.ts";

const PATH = "Art/roof.tkrart";
const IDENTITY = createDocumentIdentity("memory-project", PATH);
const SOURCE = [
  "contract: artwork-source",
  "version: 1.0.0-pre.1",
  "metadata: {source: original} # preserve metadata",
  "canvas: [64, 32]",
  "layers:",
  "  - {id: shingles, name: Shingles, visible: true, opacity: 255} # keep layer form",
  "regions:",
  "  - {id: roof-west, name: West roof}",
  "frames:",
  "  - id: rest",
  "    name: Rest # keep comment",
  "    durationMs: 200",
  "    cels:",
  "      - {layer: shingles, png: .tkr-artwork-pixels/1111111111111111111111111111111111111111111111111111111111111111.png, offset: [0, 0]}",
  "    regions:",
  "      - {region: roof-west, rect: [0, 0, 32, 32]}",
  "    recipe: null",
  "    overrides: []",
  "retired: {layers: [], frames: [], regions: []}",
  "pluginData: {com.example.tool: {version: 1.0, data: [future, values]}} # preserve plugin bytes",
  "",
].join("\n");
const TWO_FRAME_SOURCE = SOURCE.replace(
  "frames:\n  - id: rest\n",
  "frames:\n  - id: lead\n    name: Lead\n    durationMs: 100\n    cels: []\n    regions: []\n    recipe: null\n    overrides: []\n  - id: rest\n",
);

test("artwork source preserves records through edit, undo, redo, save and reopen", async () => {
  const host = createMemoryPlatformServices({ files: { [PATH]: utf8Encode(SOURCE) } });
  const opened = await openArtworkSourceDocument(host.fs, IDENTITY);
  ok(opened.ok);
  const document = opened.document;
  equal(document.kind, "artwork-source");
  equal(document.getSnapshot().artwork.frames[0]?.id, "rest");
  equal(document.getSnapshot().artwork.layers[0]?.id, "shingles");
  const applied = document.apply({ type: "set-artwork-source-property", collection: "frames", recordId: "rest", property: "name", value: "Idle" });
  ok(applied.ok);
  const edited = SOURCE.replace("name: Rest # keep comment", "name: \"Idle\" # keep comment");
  deepEqual(document.serialize(), utf8Encode(edited));
  equal(document.getSnapshot().sourceText, edited, "preview text is the accepted unsaved source, including comments");
  equal(document.undo(applied.editId).ok, true);
  deepEqual(document.serialize(), utf8Encode(SOURCE));
  equal(document.getSnapshot().sourceText, SOURCE);
  equal(document.redo(applied.editId).ok, true);
  deepEqual(document.serialize(), utf8Encode(edited));
  equal(document.getSnapshot().sourceText, edited);
  ok((await document.save()).ok);
  deepEqual(host.bytesOf(PATH), utf8Encode(edited));
  const reopened = await openArtworkSourceDocument(host.fs, IDENTITY);
  ok(reopened.ok);
  deepEqual(reopened.document.serialize(), utf8Encode(edited));
  equal(reopened.document.getSnapshot().artwork.frames[0]?.id, "rest");
  equal(reopened.document.getSnapshot().artwork.frames[0]?.cels[0]?.png, ".tkr-artwork-pixels/1111111111111111111111111111111111111111111111111111111111111111.png");
});

test("pre.1 artwork upgrades explicitly and recipe plus local recolour edits are undoable and durable", async () => {
  const host = createMemoryPlatformServices({ files: { [PATH]: utf8Encode(SOURCE) } });
  const opened = await openArtworkSourceDocument(host.fs, IDENTITY);
  ok(opened.ok);
  const document = opened.document;
  const upgraded = document.apply({ type: "upgrade-artwork-source-pre2" });
  ok(upgraded.ok);
  const recipe = document.apply({
    type: "set-artwork-source-recipe",
    frameId: "rest",
    recipe: {
      inputs: [{
        sample: { file: "Art/palette.png", rect: [0, 0, 32, 32] },
        offset: [0, 0],
        transform: { flipX: true, quarterTurns: 1 },
        recolour: [{ from: [89, 42, 35], to: [20, 40, 60] }],
      }],
    },
  });
  ok(recipe.ok);
  const override = document.apply({
    type: "set-artwork-source-overrides",
    frameId: "rest",
    overrides: [{ rect: [0, 0, 32, 32], recolour: [{ from: [20, 40, 60], to: [70, 80, 90] }] }],
  });
  ok(override.ok);
  const revised = document.serialize();
  equal(document.getSnapshot().artwork.version, "1.0.0-pre.2");
  equal(document.undo(override.editId).ok, true);
  equal(document.undo(recipe.editId).ok, true);
  equal(document.undo(upgraded.editId).ok, true);
  deepEqual(document.serialize(), utf8Encode(SOURCE), "Undo returns the pre.1 source exactly rather than silently upgrading it");
  equal(document.redo(upgraded.editId).ok, true);
  equal(document.redo(recipe.editId).ok, true);
  equal(document.redo(override.editId).ok, true);
  deepEqual(document.serialize(), revised);
  ok((await document.save()).ok);
  const reopened = await openArtworkSourceDocument(host.fs, IDENTITY);
  ok(reopened.ok);
  deepEqual(reopened.document.serialize(), revised);
  const frame = reopened.document.getSnapshot().artwork.frames[0]!;
  const savedInput = frame.recipe?.inputs[0];
  ok(savedInput !== undefined && "transform" in savedInput);
  equal(savedInput.transform.quarterTurns, 1);
  const local = frame.overrides[0];
  ok(local !== undefined && "recolour" in local);
  deepEqual(local.recolour, [{ from: [20, 40, 60], to: [70, 80, 90] }]);
});

test("native region creation is one frozen standalone command per gesture across Undo/Redo and Save", async () => {
  const host = createMemoryPlatformServices({ files: { [PATH]: utf8Encode(SOURCE) } });
  const opened = await openArtworkSourceDocument(host.fs, IDENTITY);
  ok(opened.ok);
  const document = opened.document;
  const firstRect: [number, number, number, number] = [1, 2, 10, 11];
  const first = document.apply({ type: "add-artwork-source-region", frameId: "rest", regionId: "awning", name: "Awning", rect: firstRect });
  ok(first.ok);
  firstRect[0] = 31;
  const second = document.apply({ type: "add-artwork-source-region", frameId: "rest", regionId: "chimney", name: "Chimney", rect: [20, 0, 8, 12] });
  ok(second.ok);
  const created = document.serialize();
  const artwork = document.getSnapshot().artwork;
  deepEqual(artwork.regions.slice(-2), [{ id: "awning", name: "Awning" }, { id: "chimney", name: "Chimney" }]);
  deepEqual(artwork.frames[0]?.regions.slice(-2).map((entry) => entry.rect), [[1, 2, 10, 11], [20, 0, 8, 12]]);
  equal(document.undo(second.editId).ok, true);
  equal(document.getSnapshot().artwork.regions.at(-1)?.id, "awning");
  equal(document.undo(first.editId).ok, true);
  equal(document.getSnapshot().artwork.regions.some((entry) => entry.id === "awning"), false);
  equal(document.redo(first.editId).ok, true);
  equal(document.redo(second.editId).ok, true);
  deepEqual(document.serialize(), created);
  firstRect[1] = 29;
  equal(document.undo(second.editId).ok, true);
  equal(document.undo(first.editId).ok, true);
  equal(document.redo(first.editId).ok, true);
  equal(document.redo(second.editId).ok, true);
  deepEqual(document.serialize(), created);
});

test("native region creation rejects unknown and invalid input without history", async () => {
  const host = createMemoryPlatformServices({ files: { [PATH]: utf8Encode(SOURCE) } });
  const opened = await openArtworkSourceDocument(host.fs, IDENTITY);
  ok(opened.ok);
  const document = opened.document;
  equal(artworkSourceCodec.isCommand({ type: "create-region", frameId: "rest", regionId: "bad", name: "Unknown", rect: [0, 0, 1, 1] }), false);
  const invalid = document.apply({ type: "add-artwork-source-region", frameId: "rest", regionId: "bad", name: "", rect: [0, 0, 1, 1] });
  equal(invalid.ok, false);
  deepEqual(document.serialize(), utf8Encode(SOURCE));
});
test("native artwork frame duplication isolates a copied record and survives Undo, Redo, Save and reopen", async () => {
  const host = createMemoryPlatformServices({ files: { [PATH]: utf8Encode(SOURCE) } });
  const opened = await openArtworkSourceDocument(host.fs, IDENTITY);
  ok(opened.ok);
  const document = opened.document;
  const originalFrame = document.getSnapshot().artwork.frames[0]!;
  const copied = document.apply({
    type: "duplicate-artwork-source-frame", frameId: "rest", duplicateId: "rest-copy", name: "Rest copy",
  });
  ok(copied.ok);
  const firstCopy = document.getSnapshot().artwork.frames[1]!;
  deepEqual(firstCopy, { ...originalFrame, id: "rest-copy", name: "Rest copy" });
  deepEqual(document.getSnapshot().artwork.frames[0], originalFrame);
  const moved = document.apply({
    type: "set-artwork-source-region-rect", frameId: "rest-copy", regionId: "roof-west",
    previousRect: [0, 0, 32, 32], rect: [16, 0, 48, 32],
  });
  ok(moved.ok);
  deepEqual(document.getSnapshot().artwork.frames[0], originalFrame, "editing the duplicate cannot mutate the source frame");
  deepEqual(document.getSnapshot().artwork.frames[1]?.regions[0]?.rect, [16, 0, 48, 32]);
  const savedSource = document.serialize();
  equal(document.undo(moved.editId).ok, true);
  deepEqual(document.getSnapshot().artwork.frames[1], firstCopy);
  equal(document.undo(copied.editId).ok, true);
  deepEqual(document.serialize(), utf8Encode(SOURCE));
  equal(document.redo(copied.editId).ok, true);
  equal(document.redo(moved.editId).ok, true);
  deepEqual(document.serialize(), savedSource);
  ok((await document.save()).ok);
  deepEqual(host.bytesOf(PATH), savedSource);
  const reopened = await openArtworkSourceDocument(host.fs, IDENTITY);
  ok(reopened.ok);
  deepEqual(reopened.document.getSnapshot().artwork.frames[0], originalFrame);
  deepEqual(reopened.document.getSnapshot().artwork.frames[1]?.regions[0]?.rect, [16, 0, 48, 32]);
  equal(reopened.document.getSnapshot().artwork.frames[1]?.cels[0]?.png, originalFrame.cels[0]?.png);
  equal(reopened.document.getSnapshot().sourceText.includes("# preserve metadata"), true);
  equal(reopened.document.getSnapshot().sourceText.includes("# preserve plugin bytes"), true);
});

test("native artwork frame duplication refuses active or retired IDs and unknown source frames", async () => {
  const source = SOURCE.replace("retired: {layers: [], frames: [], regions: []}", "retired: {layers: [], frames: [gone], regions: []}");
  const host = createMemoryPlatformServices({ files: { [PATH]: utf8Encode(source) } });
  const opened = await openArtworkSourceDocument(host.fs, IDENTITY);
  ok(opened.ok);
  const document = opened.document;
  for (const command of [
    { type: "duplicate-artwork-source-frame" as const, frameId: "missing", duplicateId: "new-frame", name: "Copy" },
    { type: "duplicate-artwork-source-frame" as const, frameId: "rest", duplicateId: "rest", name: "Copy" },
    { type: "duplicate-artwork-source-frame" as const, frameId: "rest", duplicateId: "gone", name: "Copy" },
    { type: "duplicate-artwork-source-frame" as const, frameId: "rest", duplicateId: "bad id", name: "Copy" },
    { type: "duplicate-artwork-source-frame" as const, frameId: "rest", duplicateId: "new-frame", name: " " },
  ]) {
    equal(document.apply(command).ok, false);
    deepEqual(document.serialize(), utf8Encode(source));
    equal(document.getSnapshot().edits.length, 0);
  }
});

test("native frame region geometry edits undo, redo, save and reopen without changing its identity or pixel references", async () => {
  const host = createMemoryPlatformServices({ files: { [PATH]: utf8Encode(SOURCE) } });
  const opened = await openArtworkSourceDocument(host.fs, IDENTITY);
  ok(opened.ok);
  const document = opened.document;
  const applied = document.apply({
    type: "set-artwork-source-region-rect", frameId: "rest", regionId: "roof-west",
    previousRect: [0, 0, 32, 32], rect: [16, 0, 48, 32],
  });
  ok(applied.ok);
  const moved = SOURCE.replace("rect: [0, 0, 32, 32]", "rect: [16, 0, 48, 32]");
  deepEqual(document.serialize(), utf8Encode(moved));
  equal(document.getSnapshot().artwork.frames[0]?.regions[0]?.rect.toString(), "16,0,48,32");
  equal(document.undo(applied.editId).ok, true);
  deepEqual(document.serialize(), utf8Encode(SOURCE));
  equal(document.redo(applied.editId).ok, true);
  ok((await document.save()).ok);
  deepEqual(host.bytesOf(PATH), utf8Encode(moved));
  const reopened = await openArtworkSourceDocument(host.fs, IDENTITY);
  ok(reopened.ok);
  equal(reopened.document.getSnapshot().artwork.frames[0]?.regions[0]?.rect.toString(), "16,0,48,32");
  equal(reopened.document.getSnapshot().artwork.frames[0]?.cels[0]?.png, ".tkr-artwork-pixels/1111111111111111111111111111111111111111111111111111111111111111.png");
});

test("native frame region geometry refuses stale drafts and crops outside the canvas", async () => {
  const host = createMemoryPlatformServices({ files: { [PATH]: utf8Encode(SOURCE) } });
  const opened = await openArtworkSourceDocument(host.fs, IDENTITY);
  ok(opened.ok);
  const document = opened.document;
  equal(document.apply({
    type: "set-artwork-source-region-rect", frameId: "rest", regionId: "roof-west",
    previousRect: [32, 0, 32, 32], rect: [1, 0, 32, 32],
  }).ok, false);
  equal(document.apply({
    type: "set-artwork-source-region-rect", frameId: "rest", regionId: "roof-west",
    previousRect: [0, 0, 32, 32], rect: [33, 0, 32, 32],
  }).ok, false);
  deepEqual(document.serialize(), utf8Encode(SOURCE));
});

test("native canvas growth is one undoable manifest edit and preserves unrelated concurrent record edits", async () => {
  const host = createMemoryPlatformServices({ files: { [PATH]: utf8Encode(TWO_FRAME_SOURCE) } });
  const opened = await openArtworkSourceDocument(host.fs, IDENTITY);
  ok(opened.ok);
  const document = opened.document;
  ok(document.apply({ type: "set-artwork-source-property", collection: "frames", recordId: "rest", property: "name", value: "Idle" }).ok);
  const renamed = TWO_FRAME_SOURCE.replace("name: Rest # keep comment", "name: \"Idle\" # keep comment");
  const before = document.getSnapshot().artwork;
  const applied = document.apply({ type: "grow-artwork-source-canvas", previousCanvas: [64, 32], canvas: [96, 48] });
  ok(applied.ok);
  const grown = renamed.replace("canvas: [64, 32]", "canvas: [96, 48]");
  deepEqual(document.serialize(), utf8Encode(grown));
  deepEqual(document.getSnapshot().artwork, { ...before, canvas: [96, 48] });
  equal(document.undo(applied.editId).ok, true);
  deepEqual(document.serialize(), utf8Encode(renamed));
  equal(document.redo(applied.editId).ok, true);
  deepEqual(document.serialize(), utf8Encode(grown));
  ok((await document.save()).ok);
  deepEqual(host.bytesOf(PATH), utf8Encode(grown));
  const reopened = await openArtworkSourceDocument(host.fs, IDENTITY);
  ok(reopened.ok);
  deepEqual(reopened.document.serialize(), utf8Encode(grown));
});

for (const tuple of ["previousCanvas", "canvas"] as const) {
  test(`native canvas growth captures ${tuple} before the caller mutates it after Save`, async () => {
    const host = createMemoryPlatformServices({ files: { [PATH]: utf8Encode(SOURCE) } });
    const opened = await openArtworkSourceDocument(host.fs, IDENTITY);
    ok(opened.ok);
    const document = opened.document;
    const command = { type: "grow-artwork-source-canvas" as const, previousCanvas: [64, 32] as [number, number], canvas: [96, 48] as [number, number] };
    const applied = document.apply(command);
    ok(applied.ok);
    ok((await document.save()).ok);
    const saved = utf8Encode(SOURCE.replace("canvas: [64, 32]", "canvas: [96, 48]"));
    command[tuple][0] = 100;
    ok(document.undo(applied.editId).ok);
    deepEqual(document.serialize(), utf8Encode(SOURCE));
    ok(document.redo(applied.editId).ok);
    deepEqual(document.serialize(), saved);
    deepEqual(host.bytesOf(PATH), saved);
    equal(document.getSnapshot().dirty, false);
  });
}

test("native canvas growth rejects stale coalescing and keeps consecutive growth as separate undo steps", async () => {
  const host = createMemoryPlatformServices({ files: { [PATH]: utf8Encode(SOURCE) } });
  const opened = await openArtworkSourceDocument(host.fs, IDENTITY);
  ok(opened.ok);
  const document = opened.document;
  const options = { coalesce: "canvas-growth" };
  const first = document.apply({ type: "grow-artwork-source-canvas", previousCanvas: [64, 32], canvas: [96, 48] }, options);
  ok(first.ok);
  equal(document.apply({ type: "grow-artwork-source-canvas", previousCanvas: [64, 32], canvas: [128, 64] }, options).ok, false);
  deepEqual(document.getSnapshot().artwork.canvas, [96, 48]);
  const second = document.apply({ type: "grow-artwork-source-canvas", previousCanvas: [96, 48], canvas: [128, 64] }, options);
  ok(second.ok);
  ok(first.editId !== second.editId);
  ok(document.undo(second.editId).ok);
  deepEqual(document.getSnapshot().artwork.canvas, [96, 48]);
  ok(document.undo(first.editId).ok);
  deepEqual(document.serialize(), utf8Encode(SOURCE));
});

test("native canvas command guards reject missing tuple coordinates and ignore shadowed array methods", async () => {
  const missingWidth = new Array<number>(2);
  missingWidth[1] = 32;
  const missingHeight = new Array<number>(2);
  missingHeight[0] = 64;
  for (const sparse of [new Array<number>(2), missingWidth, missingHeight]) {
    equal(artworkSourceCodec.isCommand({ type: "grow-artwork-source-canvas", previousCanvas: sparse, canvas: [96, 48] }), false);
    equal(artworkSourceCodec.isCommand({ type: "grow-artwork-source-canvas", previousCanvas: [64, 32], canvas: sparse }), false);
  }
  const host = createMemoryPlatformServices({ files: { [PATH]: utf8Encode(SOURCE) } });
  const opened = await openArtworkSourceDocument(host.fs, IDENTITY);
  ok(opened.ok);
  const previousCanvas = Object.assign([64, 32] as [number, number], { every: 0 });
  const canvas = Object.assign([96, 48] as [number, number], { every: 0 });
  ok(opened.document.apply({ type: "grow-artwork-source-canvas", previousCanvas, canvas }).ok);
  deepEqual(opened.document.serialize(), utf8Encode(SOURCE.replace("canvas: [64, 32]", "canvas: [96, 48]")));
});

test("native canvas growth refuses stale dimensions and invalid bounds without history or partial edits", async () => {
  const host = createMemoryPlatformServices({ files: { [PATH]: utf8Encode(TWO_FRAME_SOURCE) } });
  const opened = await openArtworkSourceDocument(host.fs, IDENTITY);
  ok(opened.ok);
  const document = opened.document;
  for (const [previousCanvas, canvas] of [
    [[63, 32], [96, 48]], [[64, 31], [96, 48]], [[64, 32], [64, 32]],
    [[64, 32], [63, 48]], [[64, 32], [96, 31]], [[64, 32], [96.5, 48]],
    [[64, 32], [8192, 1025]], [[64, 32], [8193, 32]],
  ] as const) {
    const applied = document.apply({ type: "grow-artwork-source-canvas", previousCanvas, canvas });
    equal(applied.ok, false, `refuse ${previousCanvas.toString()} → ${canvas.toString()}`);
    deepEqual(document.serialize(), utf8Encode(TWO_FRAME_SOURCE));
    equal(document.getSnapshot().dirty, false);
    equal(document.getSnapshot().edits.length, 0);
  }
});
test("artwork source commands resolve stable record IDs rather than array positions", async () => {
  const host = createMemoryPlatformServices({ files: { [PATH]: utf8Encode(TWO_FRAME_SOURCE) } });
  const opened = await openArtworkSourceDocument(host.fs, IDENTITY);
  ok(opened.ok);
  const applied = opened.document.apply({ type: "set-artwork-source-property", collection: "frames", recordId: "rest", property: "name", value: "Idle" });
  ok(applied.ok);
  equal(opened.document.getSnapshot().artwork.frames[0]?.name, "Lead");
  equal(opened.document.getSnapshot().artwork.frames[1]?.name, "Idle");
});


test("refused artwork source save leaves dirty source available for retry", async () => {
  const host = createMemoryPlatformServices({ files: { [PATH]: utf8Encode(SOURCE) } });
  const opened = await openArtworkSourceDocument(host.fs, IDENTITY);
  ok(opened.ok);
  const document = opened.document;
  const applied = document.apply({ type: "set-artwork-source-property", collection: "layers", recordId: "shingles", property: "name", value: "Roof shingles" });
  ok(applied.ok);
  const edited = SOURCE.replace("name: Shingles", "name: \"Roof shingles\"");
  host.failWrites({ code: "io-error", message: "disk is read-only" });
  const refused = await document.save();
  deepEqual(refused, { ok: false, failure: { document: PATH, kind: "write", code: "io-error", message: "Could not save Art/roof.tkrart: disk is read-only" } });
  equal(document.getSnapshot().dirty, true);
  deepEqual(document.serialize(), utf8Encode(edited));
  deepEqual(host.bytesOf(PATH), utf8Encode(SOURCE));
  host.failWrites(null);
  ok((await document.save()).ok);
  deepEqual(host.bytesOf(PATH), utf8Encode(edited));
});

test("combined recipe and override edits validate the final bounded source atomically", () => {
  const overrides = Array.from({ length: 850 }, () => ({
    rect: [0, 0, 1, 1] as const,
    recolour: [{ from: [1, 2, 3] as const, to: [4, 5, 6] as const }],
  }));
  const recipe = {
    inputs: Array.from({ length: 850 }, () => ({
      sample: { file: "Art/palette.png", rect: [0, 0, 1, 1] as const },
      offset: [0, 0] as const,
      transform: { flipX: false, quarterTurns: 0 as const },
      recolour: [{ from: [1, 2, 3] as const, to: [4, 5, 6] as const }],
    })),
  };
  const source = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace("    overrides: []", `    overrides: ${JSON.stringify(overrides)}`);
  const accepted = readArtworkSource(source);
  ok(accepted.ok);
  const sequential = setArtworkSourceRecipe(source, "rest", recipe);
  ok(!sequential.ok && sequential.problems.some((problem) => problem.message.includes("32768 core nodes")));
  const applied = setArtworkSourceRecipeAndOverrides(source, "rest", { recipe, overrides: [] });
  ok(applied.ok);
  equal(applied.artwork.frames[0]?.recipe?.inputs.length, 850);
  equal(applied.artwork.frames[0]?.overrides.length, 0);
});

test("combined override edits preserve untouched block-recipe comments and skip no-op recipe writes", async () => {
  const source = SOURCE.replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2").replace("    recipe: null", [
    "    recipe:",
    "      inputs: # authored comment inside recipe",
    "        - sample: {file: Art/palette.png, rect: [0, 0, 32, 32]}",
    "          offset: [0, 0]",
    "          transform: {flipX: false, quarterTurns: 0}",
    "          recolour: [{from: [1, 2, 3], to: [4, 5, 6]}]",
  ].join("\n"));
  const host = createMemoryPlatformServices({ files: { [PATH]: utf8Encode(source) } });
  const opened = await openArtworkSourceDocument(host.fs, IDENTITY);
  ok(opened.ok, JSON.stringify(opened));
  const document = opened.document;
  const recipe = document.getSnapshot().artwork.frames[0]!.recipe;
  equal(document.apply({ type: "set-artwork-source-recipe-and-overrides", frameId: "rest", recipe }).ok, false);
  equal(document.getSnapshot().sourceText, source);
  const applied = document.apply({
    type: "set-artwork-source-recipe-and-overrides",
    frameId: "rest",
    overrides: [{ rect: [0, 0, 1, 1], recolour: [{ from: [1, 2, 3], to: [4, 5, 6] }] }],
  });
  ok(applied.ok);
  const edited = document.getSnapshot().sourceText;
  ok(edited.includes("inputs: # authored comment inside recipe"));
  equal(document.getSnapshot().artwork.frames[0]?.overrides.length, 1);
  ok(document.undo(applied.editId).ok);
  equal(document.getSnapshot().sourceText, source);
  ok(document.redo(applied.editId).ok);
  equal(document.getSnapshot().sourceText, edited);
});
test("artwork source is an independently registered kind and refuses invalid properties", async () => {
  equal(kindForPath("Art/roof.tkrart")?.id, "artwork-source");
  equal(DOCUMENT_KINDS.filter((kind) => kind.id === "artwork-source" && kind.extensions.includes(".tkrart")).length, 1);
  const host = createMemoryPlatformServices({ files: { [PATH]: utf8Encode(SOURCE) } });
  const opened = await openArtworkSourceDocument(host.fs, IDENTITY);
  ok(opened.ok);
  const before = opened.document.getSnapshot();
  equal(opened.document.apply({ type: "set-artwork-source-property", collection: "frames", recordId: "rest", property: "durationMs", value: -1 }).ok, false);
  equal(opened.document.apply({ type: "set-artwork-source-property", collection: "frames", recordId: "rest", property: "id", value: "edited" }).ok, false);
  equal(opened.document.getSnapshot(), before);
});
