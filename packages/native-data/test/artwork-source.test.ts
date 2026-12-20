import { deepEqual, equal, ok } from "node:assert/strict";
import test from "node:test";
import { isSeq, parseDocument } from "yaml";
import { addArtworkSourceRegion, artworkSourceReferences, checkDocuments, growArtworkSourceCanvas, insertArtworkSourceLayer, readArtworkSource, readArtworkSourceWithMetrics, setArtworkSourceOverrides, setArtworkSourceProperty, setArtworkSourceRecipe, setArtworkSourceRecipeAndOverrides, upgradeArtworkSourceToPre2, writeArtworkSource, type ArtworkSource } from "../src/index.ts";

const PNG = `.tkr-artwork-pixels/${"1".repeat(64)}.png`;
const SOURCE = `# author comment\ncontract: artwork-source\nversion: 1.0.0-pre.1\ncanvas: [4, 4]\nlayers:\n  - {id: ink, name: Ink, visible: true, opacity: 255} # layer residue\nregions:\n  - {id: bank, name: Bank}\nframes:\n  - id: still\n    name: Still\n    durationMs: 200\n    cels:\n      - {layer: ink, png: ${PNG}, offset: [0, 0]}\n    regions:\n      - {region: bank, rect: [0, 0, 4, 4]}\n    recipe: null\n    overrides: []\nretired: {layers: [], frames: [], regions: []}\n`;

void test("artwork source reads a valid layered, framed document without losing its authored source", () => {
  const result = readArtworkSourceWithMetrics(SOURCE);
  ok(result.ok);
  equal(result.artwork.layers[0]?.id, "ink");
  equal(result.artwork.frames[0]?.regions[0]?.region, "bank");
  equal(result.metrics.utf8Bytes, new TextEncoder().encode(SOURCE).length);
  equal(result.metrics.coreNodes, 70);
  deepEqual(
    [result.metrics.layers, result.metrics.regions, result.metrics.frames, result.metrics.cels, result.metrics.regionRects, result.metrics.recipeInputs, result.metrics.patches, result.metrics.frameCanvasPixels],
    [1, 1, 1, 1, 1, 0, 0, 16],
  );
  const written = writeArtworkSource(result.artwork, result.source);
  ok(written.ok);
  equal(written.text, SOURCE);
});
void test("adding a native region atomically preserves block and flow YAML, comments and CRLF", () => {
  const flow = SOURCE.replace("regions:\n  - {id: bank, name: Bank}", "regions: [{id: bank, name: Bank}]")
    .replace("    regions:\n      - {region: bank, rect: [0, 0, 4, 4]}", "    regions: [{region: bank, rect: [0, 0, 4, 4]}]")
    .replaceAll("\n", "\r\n");
  const result = addArtworkSourceRegion(flow, "still", "roof-east", "East roof", [1, 1, 2, 2]);
  ok(result.ok);
  ok(result.text.includes("regions: [{id: bank, name: Bank}, {\"id\":\"roof-east\",\"name\":\"East roof\"}]"));
  ok(result.text.includes("regions: [{region: bank, rect: [0, 0, 4, 4]}, {\"region\":\"roof-east\",\"rect\":[1,1,2,2]}]"));
  ok(result.text.includes("# author comment\r\n"));
  ok(result.text.includes("# layer residue\r\n"));
  equal(result.text.includes("\n") && result.text.includes("\r\n"), true);
  const parsed = readArtworkSource(result.text);
  ok(parsed.ok);
  deepEqual(parsed.artwork.regions.at(-1), { id: "roof-east", name: "East roof" });
  deepEqual(parsed.artwork.frames[0]?.regions.at(-1), { region: "roof-east", rect: [1, 1, 2, 2] });
  const flowEmpty = flow.replace("regions: [{id: bank, name: Bank}]", "regions: []").replace("regions: [{region: bank, rect: [0, 0, 4, 4]}]", "regions: []");
  const empty = addArtworkSourceRegion(flowEmpty, "still", "roof-east", "East roof", [0, 0, 1, 1]);
  ok(empty.ok);
  ok(readArtworkSource(empty.text).ok);
});
void test("region insertion handles trailing flow separators, source-derived indentation, EOF and JSON text", () => {
  const trailing = SOURCE
    .replace("regions:\n  - {id: bank, name: Bank}", "regions: [{id: bank, name: Bank}, # inline global comment\n  ]")
    .replace("    regions:\n      - {region: bank, rect: [0, 0, 4, 4]}", "    regions: [{region: bank, rect: [0, 0, 4, 4]},\n      ]");
  const flow = addArtworkSourceRegion(trailing, "still", "roof-east", "East roof", [1, 1, 2, 2]);
  ok(flow.ok);
  ok(flow.text.includes("{id: bank, name: Bank}, # inline global comment\n  {\"id\":\"roof-east\",\"name\":\"East roof\"}"));
  ok(flow.text.includes("{region: bank, rect: [0, 0, 4, 4]},\n      {\"region\":\"roof-east\",\"rect\":[1,1,2,2]}"));
  ok(readArtworkSource(flow.text).ok);
  const wholeLine = SOURCE
    .replace("regions:\n  - {id: bank, name: Bank}", "regions: [{id: bank, name: Bank},\n  # between global regions\n  {id: second, name: Second}]")
    .replace("    regions:\n      - {region: bank, rect: [0, 0, 4, 4]}", "    regions: [{region: bank, rect: [0, 0, 4, 4]},\n      # between frame crops\n      {region: second, rect: [0, 0, 1, 1]}]");
  const commented = addArtworkSourceRegion(wholeLine, "still", "roof-east", "East roof", [1, 1, 2, 2]);
  ok(commented.ok);
  ok(commented.text.includes("# between global regions\n"));
  ok(commented.text.includes("# between frame crops\n"));
  ok(readArtworkSource(commented.text).ok);

  const customIndent = SOURCE
    .replace("regions:\n  - {id: bank, name: Bank}", "regions:\n    - {id: bank, name: Bank}")
    .replace("    regions:\n      - {region: bank, rect: [0, 0, 4, 4]}", "    regions:\n        - {region: bank, rect: [0, 0, 4, 4]}")
  const indentless = SOURCE
    .replace("regions:\n  - {id: bank, name: Bank}", "regions:\n- {id: bank, name: Bank}")
    .replace("    regions:\n      - {region: bank, rect: [0, 0, 4, 4]}", "    regions:\n    - {region: bank, rect: [0, 0, 4, 4]}");
  const indentlessEdit = addArtworkSourceRegion(indentless, "still", "roof-east", "East roof", [1, 1, 2, 2]);
  ok(indentlessEdit.ok);
  ok(indentlessEdit.text.includes("\n- {\"id\":\"roof-east\",\"name\":\"East roof\"}\n"));
  ok(indentlessEdit.text.includes("\n    - {\"region\":\"roof-east\",\"rect\":[1,1,2,2]}\n"));
  const indented = addArtworkSourceRegion(customIndent, "still", "roof-east", "East roof", [1, 1, 2, 2]);
  ok(indented.ok);
  ok(indented.text.includes("\n    - {\"id\":\"roof-east\",\"name\":\"East roof\"}\n"));
  ok(indented.text.includes("\n        - {\"region\":\"roof-east\",\"rect\":[1,1,2,2]}\n"));
  const noFinalNewline = addArtworkSourceRegion(SOURCE.slice(0, -1), "still", "roof-east", "East roof", [1, 1, 2, 2]);
  ok(noFinalNewline.ok);
  equal(noFinalNewline.text.endsWith("\n"), false);
  ok(readArtworkSource(noFinalNewline.text).ok);

  const parsed = readArtworkSource(SOURCE);
  ok(parsed.ok);
  const jsonSource = writeArtworkSource(parsed.artwork);
  ok(jsonSource.ok);
  const jsonEdit = addArtworkSourceRegion(jsonSource.text, "still", "roof-east", "East roof", [1, 1, 2, 2]);
  ok(jsonEdit.ok);
  const json = JSON.parse(jsonEdit.text) as { regions: readonly { id: string; name: string }[] };
  deepEqual(json.regions.at(-1), { id: "roof-east", name: "East roof" });
});

void test("native paint-layer insertion preserves the source and appends one valid layer", () => {
  const inserted = insertArtworkSourceLayer(SOURCE, { id: "ink-copy", name: "Ink copy", visible: true, opacity: 255 });
  ok(inserted.ok);
  ok(inserted.text.startsWith("# author comment\n"));
  ok(inserted.text.includes("# layer residue\n"));
  const parsed = readArtworkSource(inserted.text);
  ok(parsed.ok);
  deepEqual(parsed.artwork.layers.map(({ id }) => id), ["ink", "ink-copy"]);
});

void test("native layer insertion preserves flow, JSON, comments and CRLF sources", () => {
  const original = readArtworkSource(SOURCE);
  ok(original.ok);
  const json = writeArtworkSource(original.artwork);
  ok(json.ok);
  const flow = SOURCE.replace("layers:\n  - {id: ink, name: Ink, visible: true, opacity: 255} # layer residue",
    "layers: [{id: ink, name: Ink, visible: true, opacity: 255}, # layer residue\n  ]");
  const layer = { id: "original", name: "Original: \"ink\"", visible: false, opacity: 255 };
  for (const text of [flow, flow.replace("}, # layer", "} # layer"), SOURCE.replaceAll("\n", "\r\n"), json.text]) {
    const inserted = insertArtworkSourceLayer(text, layer);
    ok(inserted.ok, JSON.stringify(inserted));
    const parsed = readArtworkSource(inserted.text);
    ok(parsed.ok);
    deepEqual(parsed.artwork.layers, [...original.artwork.layers, layer]);
    deepEqual(parsed.artwork.frames, original.artwork.frames);
    if (text === json.text) {
      const value: unknown = JSON.parse(inserted.text);
      ok(value !== null && typeof value === "object" && "layers" in value);
      deepEqual(value.layers, [...original.artwork.layers, layer]);
    } else {
      ok(inserted.text.includes("# layer residue"));
      const suffix = text.slice(text.indexOf("regions:"));
      ok(inserted.text.endsWith(suffix));
    }
    if (text.includes("\r\n")) equal(/(^|[^\r])\n/.test(inserted.text), false);
  }
  const empty = writeArtworkSource({ ...original.artwork, layers: [], frames: original.artwork.frames.map(frame => ({ ...frame, cels: [] })) });
  ok(empty.ok);
  const inserted = insertArtworkSourceLayer(empty.text, layer);
  ok(inserted.ok);
  const value: unknown = JSON.parse(inserted.text);
  ok(value !== null && typeof value === "object" && "layers" in value);
  deepEqual(value.layers, [layer]);
});

void test("adding a native region refuses retired IDs, missing frames, invalid names and out-of-bounds crops atomically", () => {
  const retired = SOURCE.replace("regions: []}", "regions: [roof-east]}");
  for (const [frame, id, name, rect] of [
    ["still", "bank", "Reuse active", [0, 0, 1, 1]],
    ["still", "roof-east", "Retired", [0, 0, 1, 1]],
    ["missing", "roof-east", "Missing frame", [0, 0, 1, 1]],
    ["still", "roof-east", " ", [0, 0, 1, 1]],
    ["still", "roof-east", "Outside", [3, 3, 2, 1]],
  ] as const) {
    const source = id === "roof-east" && name === "Retired" ? SOURCE.replace("regions: []}", "regions: [roof-east]}") : SOURCE;
    equal(addArtworkSourceRegion(source, frame, id, name, rect).ok, false);
  }
  equal(retired.includes("retired: {layers: [], frames: [], regions: [roof-east]}"), true);
});

void test("property edits splice one scalar and retain comments, ordering and authored style", () => {
  const result = setArtworkSourceProperty(SOURCE, ["layers", 0, "opacity"], 127);
  ok(result.ok);
  equal(result.text.includes("# author comment"), true);
  equal(result.text.includes("# layer residue"), true);
  equal(result.text.includes("opacity: 127"), true);
  equal(result.text.replace("opacity: 127", "opacity: 255"), SOURCE);
});

void test("canvas growth splices only changed dimensions and preserves crops, offsets, references and opaque text", () => {
  const authored = SOURCE.replace("canvas: [4, 4]", "canvas:\n  - 0x04 # width\n  - 4 # height")
    .replace("offset: [0, 0]", "offset: [5, -1]")
    .replace("recipe: null", "recipe: {inputs: [{sample: {source: art/missing.tkrart, frame: still, region: bank}, offset: [1, -1]}]}")
    .replace("overrides: []", `overrides: [{png: ${PNG}, offset: [4, 0]}]`)
    + "pluginData: {com.example.growth: {version: '1.0.0', data: [future, values]}} # retain opaque bytes\n";
  const before = readArtworkSource(authored);
  ok(before.ok);
  for (const canvas of [[8, 6], [4, 6]] as const) {
    const result = growArtworkSourceCanvas(authored, canvas);
    ok(result.ok);
    const expected = authored.replace("- 4 # height", "- 6 # height");
    equal(result.text, canvas[0] === 4 ? expected : expected.replace("- 0x04 # width", "- 8 # width"));
    const after = readArtworkSource(result.text);
    ok(after.ok);
    deepEqual(after.artwork, { ...before.artwork, canvas });
    deepEqual(artworkSourceReferences(after.artwork), artworkSourceReferences(before.artwork));
  }
});

void test("canvas growth refuses shrinking either axis, unchanged sizes and invalid dimensions", () => {
  const roomy = SOURCE.replace("canvas: [4, 4]", "canvas: [8, 8]");
  for (const canvas of [[7, 9], [9, 7]] as const) {
    equal(growArtworkSourceCanvas(roomy, canvas).ok, false, "shrinking must be refused even when every existing crop still fits");
  }
  for (const canvas of [[3, 5], [5, 3], [4, 4], [4.5, 5], [5, 4.5], [-1, 5], [5, -1], [8193, 4], [4, 8193], [Infinity, 4], [4, NaN]] as const) {
    const result = growArtworkSourceCanvas(SOURCE, canvas);
    equal(result.ok, false, `refuse canvas ${canvas.toString()}`);
  }
});

void test("canvas growth validates sparse tuples without calling shadowed array methods", () => {
  equal(growArtworkSourceCanvas(SOURCE, new Array<number>(2) as unknown as ArtworkSource["canvas"]).ok, false);
  const canvas = Object.assign([6, 4] as [number, number], { every: 0 });
  const result = growArtworkSourceCanvas(SOURCE, canvas);
  ok(result.ok);
  equal(result.text, SOURCE.replace("canvas: [4, 4]", "canvas: [6, 4]"));
});

void test("canvas growth enforces the all-frame pixel boundary without allocating rasters", () => {
  const twoFrames = SOURCE.replace("frames:\n", "frames:\n  - {id: blank, name: Blank, durationMs: 100, cels: [], regions: [], recipe: null, overrides: []}\n");
  equal(growArtworkSourceCanvas(SOURCE, [8192, 2048]).ok, true);
  equal(growArtworkSourceCanvas(SOURCE, [8192, 2049]).ok, false);
  equal(growArtworkSourceCanvas(twoFrames, [8192, 1024]).ok, true);
  equal(growArtworkSourceCanvas(twoFrames, [8192, 1025]).ok, false);
});

void test("duplicate IDs are rejected within their own namespace but can be reused across namespaces", () => {
  const duplicateRegion = SOURCE.replace(
    "regions:\n  - {id: bank, name: Bank}",
    "regions:\n  - {id: bank, name: Bank}\n  - {id: bank, name: Duplicate}",
  );
  equal(readArtworkSource(duplicateRegion).ok, false);
  const reused = SOURCE.replace("id: ink", "id: bank").replace("layer: ink", "layer: bank").replace("id: still", "id: bank");
  equal(readArtworkSource(reused).ok, true);
});

void test("the approved SemVer build suffix is accepted and preserved as authored", () => {
  const authored = SOURCE.replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.1+debug.7");
  const result = readArtworkSource(authored);
  ok(result.ok);
  equal(result.source, authored);
  const written = writeArtworkSource(result.artwork, result.source);
  ok(written.ok);
  equal(written.text, authored);
});

void test("invalid bounds, duplicate IDs, unsupported YAML aliases and malformed payload paths are refused", () => {
  for (const text of [
    SOURCE.replace("canvas: [4, 4]", "canvas: [8192, 8192]"),
    SOURCE.replace("regions:\n  -", "regions: &r\n  -"),
    SOURCE.replace(PNG, "../pixels.png"),
  ]) equal(readArtworkSource(text).ok, false);
});
void test("managed references reject ambiguous case-folded directory components despite exact file spelling", () => {
  const owner = SOURCE.replace("recipe: null", `recipe:
      inputs:
        - sample: {source: art/other.tkrart, frame: still, region: bank}
          offset: [0, 0]`);
  const documents = [
    { path: "Art/owner.tkrart", text: owner },
    { path: "art/other.tkrart", text: SOURCE },
    { path: "ART/neighbor.tkrart", text: SOURCE },
  ];
  const reports = checkDocuments(documents);
  deepEqual(reports.filter((problem) => problem.class === "native-art").map((problem) => problem.message), [
    "ambiguous artwork source art/other.tkrart: directory component art has names that fold to the same path",
  ]);
});

void test("managed artwork references keep their authored IDs and checker reports unresolved references", () => {
  const authored = SOURCE.replace("recipe: null", `recipe:\n      inputs:\n        - sample: {source: art/missing.tkrart, frame: ghost, region: absent}\n          offset: [0, 0]`);
  const source = readArtworkSource(authored);
  ok(source.ok);
  deepEqual(artworkSourceReferences(source.artwork).find((reference) => reference.kind === "source"), {
    path: "art/missing.tkrart", kind: "source", ownerFrame: "still", frame: "ghost", region: "absent",
    field: "frames[0].recipe.inputs[0].sample",
  });
  const reports = checkDocuments([{path:"art/consumer.tkrart",text:authored}]);
  ok(reports.some((report) => report.class === "native-art" && report.message.includes("cannot resolve artwork source")));
  equal(readArtworkSource(authored.replace("source: art/missing.tkrart", "source: ././")).ok, false);
});

void test("pre.2 recipes validate transforms, exact RGB recolours, and local recolour overrides", () => {
  const recipe = "{inputs: [{sample: {file: Art/roof.png, rect: [0, 0, 2, 3]}, offset: [-1, 2], transform: {flipX: true, quarterTurns: 1}, recolour: [{from: [10, 20, 30], to: [40, 50, 60]}]}]}";
  const overrides = "[{rect: [0, 0, 4, 4], recolour: [{from: [1, 2, 3], to: [4, 5, 6]}]}]";
  const pre2 = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace("recipe: null", `recipe: ${recipe}`)
    .replace("overrides: []", `overrides: ${overrides}`);
  const parsed = readArtworkSource(pre2);
  ok(parsed.ok);
  equal(parsed.artwork.version, "1.0.0-pre.2");
  deepEqual(parsed.artwork.frames[0]?.recipe, {
    inputs: [{
      sample: { file: "Art/roof.png", rect: [0, 0, 2, 3] },
      offset: [-1, 2],
      transform: { flipX: true, quarterTurns: 1 },
      recolour: [{ from: [10, 20, 30], to: [40, 50, 60] }],
    }],
  });
  deepEqual(parsed.artwork.frames[0]?.overrides, [{
    rect: [0, 0, 4, 4],
    recolour: [{ from: [1, 2, 3], to: [4, 5, 6] }],
  }]);
  const written = writeArtworkSource(parsed.artwork, parsed.source);
  ok(written.ok);
  equal(written.text, pre2);
  const reference = artworkSourceReferences(parsed.artwork).find((entry) => entry.kind === "raster");
  deepEqual(reference, { path: "Art/roof.png", kind: "raster", ownerFrame: "still", rect: [0, 0, 2, 3], field: "frames[0].recipe.inputs[0].sample" });

  equal(readArtworkSource(pre2.replace("quarterTurns: 1", "quarterTurns: 4")).ok, false);
  const duplicateRecolour = pre2.replace(
    "to: [40, 50, 60]}]",
    "to: [40, 50, 60]}, {from: [10, 20, 30], to: [0, 0, 0]}]",
  );
  equal(readArtworkSource(duplicateRecolour).ok, false);
  equal(readArtworkSource(pre2.replace("version: 1.0.0-pre.2", "version: 1.0.0-pre.1")).ok, false);
});
void test("explicit pre.1 upgrade preserves surrounding source and adds identity defaults to every recipe input", () => {
  const pre1 = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.1+workspace.12")
    .replace("recipe: null", "recipe: {inputs: [{sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}, offset: [-1, 1]}]} # recipe-tail");
  const upgraded = upgradeArtworkSourceToPre2(pre1);
  ok(upgraded.ok);
  ok(upgraded.text.includes("version: 1.0.0-pre.2+workspace.12"));
  ok(upgraded.text.includes('recipe: {inputs: [{"sample":{"file":"Art/roof.png","rect":[0,0,2,2]},"offset":[-1,1],"transform":{"flipX":false,"quarterTurns":0},"recolour":null}]} # recipe-tail'));
  ok(upgraded.text.includes("# author comment"));
  ok(upgraded.text.includes("# layer residue"));
  ok(upgraded.text.includes("overrides: []"));
  const parsed = readArtworkSource(upgraded.text);
  ok(parsed.ok);
  const parsedInput = parsed.artwork.frames[0]?.recipe?.inputs[0];
  ok(parsedInput !== undefined && "transform" in parsedInput);
  equal(parsedInput.transform.flipX, false);
  equal(parsedInput.recolour, null);
  equal(upgradeArtworkSourceToPre2(upgraded.text).ok, false, "upgrading an already pre.2 source is not a second mutation");
});

void test("recipe and local override replacements are validated and preserve neighboring YAML", () => {
  const recipe = { inputs: [{ sample: { file: "Art/roof.png", rect: [0, 0, 2, 2] as const }, offset: [1, 0] as const, transform: { flipX: false, quarterTurns: 0 as const }, recolour: null }] };
  const setRecipe = setArtworkSourceRecipe(SOURCE.replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2"), "still", recipe);
  ok(setRecipe.ok);
  ok(setRecipe.text.includes('"quarterTurns":0'));
  ok(setRecipe.text.includes("# layer residue"));
  const overrides = [{ rect: [0, 0, 2, 2] as const, recolour: [{ from: [1, 2, 3] as const, to: [4, 5, 6] as const }] }];
  const setOverrides = setArtworkSourceOverrides(setRecipe.text, "still", overrides);
  ok(setOverrides.ok);
  const parsed = readArtworkSource(setOverrides.text);
  ok(parsed.ok);
  deepEqual(parsed.artwork.frames[0]?.overrides, overrides);
  equal(setArtworkSourceRecipe(SOURCE, "still", recipe).ok, false, "pre.1 does not accept pre.2 recipe fields");
});

void test("combined recipe and override updates refuse non-finite numbers before JSON serialization", () => {
  const source = SOURCE.replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2");
  const result = setArtworkSourceRecipeAndOverrides(source, "still", {
    recipe: {
      inputs: [{
        sample: { file: "Art/roof.png", rect: [0, 0, 1, 1] },
        offset: [Infinity, 0],
        transform: { flipX: false, quarterTurns: 0 },
        recolour: null,
      }],
    },
  });
  ok(!result.ok);
  ok(result.problems.some((problem) => problem.message.includes("non-finite")));
});


void test("editing a recipe property preserves a comment in an unchanged block node", () => {
  const source = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace(
      "    recipe: null\n    overrides: []",
      "    recipe:\n      inputs:\n        # preserve this note\n        - {sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}, offset: [0, 0], transform: {flipX: false, quarterTurns: 0}, recolour: null}\n    overrides: []",
    );
  const recipe = {
    inputs: [{
      sample: { file: "Art/roof.png", rect: [0, 0, 2, 2] as const },
      offset: [1, 0] as const,
      transform: { flipX: false, quarterTurns: 0 as const },
      recolour: null,
    }],
  };
  const changed = setArtworkSourceRecipe(source, "still", recipe);
  ok(changed.ok);
  ok(changed.text.includes("        # preserve this note\n"));
  const parsed = readArtworkSource(changed.text);
  ok(parsed.ok);
  deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
});

void test("editing a recipe with a bare recolour key writes a valid array", () => {
  const source = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace(
      "    recipe: null\n    overrides: []",
      `    recipe:
      inputs:
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: # Keep this note
    overrides: []`,
    );
  const recipe = {
    inputs: [{
      sample: { file: "Art/roof.png", rect: [0, 0, 2, 2] as const },
      offset: [0, 0] as const,
      transform: { flipX: false, quarterTurns: 0 as const },
      recolour: [{ from: [0, 0, 0] as const, to: [255, 0, 0] as const }],
    }],
  };
  const changed = setArtworkSourceRecipe(source, "still", recipe);
  ok(changed.ok);
  ok(changed.text.includes("recolour: [") && changed.text.includes("# Keep this note"));
  const parsed = readArtworkSource(changed.text);
  ok(parsed.ok);
  deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
});

void test("appending to a flow recolour array preserves its internal comment", () => {
  const source = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace(
      "    recipe: null\n    overrides: []",
      `    recipe:
      inputs:
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: [
            {from: [0, 0, 0], to: [255, 0, 0]},
            # Keep this note
            {from: [1, 1, 1], to: [0, 0, 0]}
          ]
    overrides: []`,
    );
  const recipe = {
    inputs: [{
      sample: { file: "Art/roof.png", rect: [0, 0, 2, 2] as const },
      offset: [0, 0] as const,
      transform: { flipX: false, quarterTurns: 0 as const },
      recolour: [
        { from: [0, 0, 0] as const, to: [255, 0, 0] as const },
        { from: [1, 1, 1] as const, to: [0, 0, 0] as const },
        { from: [2, 2, 2] as const, to: [255, 255, 255] as const },
      ],
    }],
  };
  const changed = setArtworkSourceRecipe(source, "still", recipe);
  ok(changed.ok);
  ok(changed.text.includes("            # Keep this note\n"));
  const parsed = readArtworkSource(changed.text);
  ok(parsed.ok);
  deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
});

for (const offsetText of ["[0 , 0]", "[0, 0 ]"]) {
  void test(`editing a flow offset with whitespace ${offsetText} succeeds`, () => {
    const source = SOURCE
      .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
      .replace(
        "    recipe: null\n    overrides: []",
        `    recipe:
      inputs:
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: ${offsetText}
          transform: {flipX: false, quarterTurns: 0}
          recolour: [{from: [0, 0, 0], to: [255, 0, 0]}]
    overrides: []`,
      );
    const recipe = {
      inputs: [{
        sample: { file: "Art/roof.png", rect: [0, 0, 2, 2] as const },
        offset: [1, 0] as const,
        transform: { flipX: false, quarterTurns: 0 as const },
          recolour: [{ from: [0, 0, 0] as const, to: [255, 0, 0] as const }],
      }],
    };
    const changed = setArtworkSourceRecipe(source, "still", recipe);
    ok(changed.ok);
    const parsed = readArtworkSource(changed.text);
    ok(parsed.ok);
    deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
  });
}

void test("appending a recipe input preserves comments before existing inputs", () => {
  const source = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace(
      "    recipe: null\n    overrides: []",
      `    recipe:
      inputs:
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: [{from: [0, 0, 0], to: [255, 0, 0]}]
        # Keep this note
        - sample: {file: Art/roof.png, rect: [1, 0, 2, 2]}
          offset: [1, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: [{from: [0, 0, 0], to: [255, 0, 0]}]
    overrides: []`,
    );
  const recipe = {
    inputs: [
      {
        sample: { file: "Art/roof.png", rect: [0, 0, 2, 2] as const },
        offset: [0, 0] as const,
        transform: { flipX: false, quarterTurns: 0 as const },
          recolour: [{ from: [0, 0, 0] as const, to: [255, 0, 0] as const }],
      },
      {
        sample: { file: "Art/roof.png", rect: [1, 0, 2, 2] as const },
        offset: [1, 0] as const,
        transform: { flipX: false, quarterTurns: 0 as const },
          recolour: [{ from: [0, 0, 0] as const, to: [255, 0, 0] as const }],
      },
      {
        sample: { file: "Art/roof.png", rect: [2, 0, 2, 2] as const },
        offset: [2, 0] as const,
        transform: { flipX: false, quarterTurns: 0 as const },
          recolour: [{ from: [0, 0, 0] as const, to: [255, 0, 0] as const }],
      },
    ],
  };
  const changed = setArtworkSourceRecipe(source, "still", recipe);
  ok(changed.ok);
  ok(changed.text.includes("        # Keep this note\n"));
  const parsed = readArtworkSource(changed.text);
  ok(parsed.ok);
  deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
});

void test("shortening block recipe inputs preserves comments before an unchanged input", () => {
  const source = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace(
      "    recipe: null\n    overrides: []",
      `    recipe:
      inputs:
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: [{from: [0, 0, 0], to: [255, 0, 0]}]
        # Keep this note before the middle input
        - sample: {file: Art/roof.png, rect: [1, 0, 2, 2]}
          offset: [1, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: [{from: [0, 0, 0], to: [255, 0, 0]}]
        - sample: {file: Art/roof.png, rect: [2, 0, 2, 2]}
          offset: [2, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: [{from: [0, 0, 0], to: [255, 0, 0]}]
    overrides: []`,
    );
  const recipe = {
    inputs: [
      {
        sample: { file: "Art/roof.png", rect: [0, 0, 2, 2] as const },
        offset: [0, 0] as const,
        transform: { flipX: false, quarterTurns: 0 as const },
        recolour: [{ from: [0, 0, 0] as const, to: [255, 0, 0] as const }],
      },
      {
        sample: { file: "Art/roof.png", rect: [1, 0, 2, 2] as const },
        offset: [1, 0] as const,
        transform: { flipX: false, quarterTurns: 0 as const },
        recolour: [{ from: [0, 0, 0] as const, to: [255, 0, 0] as const }],
      },
    ],
  };
  const changed = setArtworkSourceRecipe(source, "still", recipe);
  ok(changed.ok);
  ok(changed.text.includes("# Keep this note before the middle input"));
  const parsed = readArtworkSource(changed.text);
  ok(parsed.ok);
  deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
});

void test("removing a dash-only recipe input preserves remaining siblings", () => {
  const source = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace(
      "    recipe: null\n    overrides: []",
      `    recipe:
      inputs:
        -
          sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
        - sample: {file: Art/roof.png, rect: [1, 0, 2, 2]}
          offset: [1, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
    overrides: []`,
    );
  const recipe = {
    inputs: [{
      sample: { file: "Art/roof.png", rect: [1, 0, 2, 2] as const },
      offset: [1, 0] as const,
      transform: { flipX: false, quarterTurns: 0 as const },
      recolour: null,
    }],
  };
  const changed = setArtworkSourceRecipe(source, "still", recipe);
  ok(changed.ok);
  const parsed = readArtworkSource(changed.text);
  ok(parsed.ok);
  deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
  ok(changed.text.includes("    overrides: []"));
  equal(changed.text.includes("        -\n"), false);
});

void test("recipe recolour cannot be edited to an empty sequence", () => {
  const source = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace(
      "    recipe: null\n    overrides: []",
      `    recipe:
      inputs:
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour:
            - from: [0, 0, 0]
              to: [1, 1, 1]
    overrides: []`,
    );
  const changed = setArtworkSourceRecipe(source, "still", {
    inputs: [{
      sample: { file: "Art/roof.png", rect: [0, 0, 2, 2] },
      offset: [0, 0],
      transform: { flipX: false, quarterTurns: 0 },
      recolour: [],
    }],
  });
  ok(!changed.ok);
});

for (const [label, removedIndex] of [["first", 0], ["middle", 1]] as const) {
  void test(`removing the ${label} block recipe input keeps notes with retained inputs`, () => {
    const source = SOURCE
      .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
      .replace(
        "    recipe: null\n    overrides: []",
        `    recipe:
      inputs:
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
        # Note before second input
        - sample: {file: Art/roof.png, rect: [1, 0, 2, 2]}
          offset: [1, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
        # Note before third input
        - sample: {file: Art/roof.png, rect: [2, 0, 2, 2]}
          offset: [2, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
    overrides: []`,
      );
    const inputs = [
      { sample: { file: "Art/roof.png", rect: [0, 0, 2, 2] as const }, offset: [0, 0] as const, transform: { flipX: false, quarterTurns: 0 as const }, recolour: null },
      { sample: { file: "Art/roof.png", rect: [1, 0, 2, 2] as const }, offset: [1, 0] as const, transform: { flipX: false, quarterTurns: 0 as const }, recolour: null },
      { sample: { file: "Art/roof.png", rect: [2, 0, 2, 2] as const }, offset: [2, 0] as const, transform: { flipX: false, quarterTurns: 0 as const }, recolour: null },
    ];
    const recipe = { inputs: inputs.filter((_, index) => index !== removedIndex) };
    const changed = setArtworkSourceRecipe(source, "still", recipe);
    ok(changed.ok);
    const parsed = readArtworkSource(changed.text);
    ok(parsed.ok);
    deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
    equal(changed.text.includes("# Note before second input"), removedIndex !== 1);
    ok(changed.text.includes("# Note before third input"));
    ok(changed.text.includes("    overrides: []"));
  });
}

void test("shrinking edited recipe inputs preserves the requested retained items", () => {
  const source = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace(
      "    recipe: null\n    overrides: []",
      `    recipe:
      inputs:
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
        - sample: {file: Art/door.png, rect: [0, 0, 2, 2]}
          offset: [1, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
        - sample: {file: Art/fence.png, rect: [0, 0, 2, 2]}
          offset: [2, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
    overrides: []`,
    );
  const input = (file: string, x: number) => ({
    sample: { file, rect: [0, 0, 2, 2] as const },
    offset: [x, 0] as const,
    transform: { flipX: false, quarterTurns: 0 as const },
    recolour: null,
  });
  const recipe = { inputs: [input("Art/door.png", 1), input("Art/fence.png", 7)] };
  const changed = setArtworkSourceRecipe(source, "still", recipe);
  ok(changed.ok);
  const parsed = readArtworkSource(changed.text);
  ok(parsed.ok);
  deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
});

void test("reordered shorter root inputs retain notes with the exact matching inputs", () => {
  const source = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace(
      "    recipe: null\n    overrides: []",
      `    recipe:
      inputs:
        # roof note
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
        # door note
        - sample: {file: Art/door.png, rect: [0, 0, 2, 2]}
          offset: [1, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
        # fence note
        - sample: {file: Art/fence.png, rect: [0, 0, 2, 2]}
          offset: [2, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
        # wall note
        - sample: {file: Art/wall.png, rect: [0, 0, 2, 2]}
          offset: [3, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
    overrides: []`,
    );
  const before = readArtworkSource(source);
  ok(before.ok);
  const originalInputs = before.artwork.frames[0]?.recipe?.inputs;
  ok(originalInputs);
  const recipe = { inputs: [originalInputs[2]!, originalInputs[0]!] };
  const changed = setArtworkSourceRecipe(source, "still", recipe);
  ok(changed.ok);
  for (const [note, file] of [["fence", "Art/fence.png"], ["roof", "Art/roof.png"]] as const) {
    const noteStart = changed.text.indexOf(`# ${note} note`);
    const fileOffset = changed.text.indexOf(file, noteStart);
    ok(noteStart >= 0 && fileOffset >= 0);
    const noteEnd = noteStart + `# ${note} note`.length;
    const nextLineStart = changed.text.indexOf("\n", noteEnd) + 1;
    const nextLineEnd = changed.text.indexOf("\n", nextLineStart);
    ok(changed.text.slice(nextLineStart, nextLineEnd).includes(file));
  }
  equal(changed.text.includes("# wall note"), false);
  const parsed = readArtworkSource(changed.text);
  ok(parsed.ok);
  deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
});

void test("a changed input before an unchanged identity anchor keeps its note and new inputs stay unowned", () => {
  const source = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace(
      "    recipe: null\n    overrides: []",
      `    recipe:
      inputs:
        # roof note
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
        # door note
        - sample: {file: Art/door.png, rect: [0, 0, 2, 2]}
          offset: [1, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
    overrides: []`,
    );
  const before = readArtworkSource(source);
  ok(before.ok);
  const original = before.artwork.frames[0]?.recipe?.inputs;
  ok(original);
  const replacement = {
    ...original[0]!,
    sample: { file: "Art/replacement.png", rect: [0, 0, 2, 2] as const },
  };
  const added = {
    sample: { file: "Art/new.png", rect: [0, 0, 2, 2] as const },
    offset: [2, 0] as const,
    transform: { flipX: false, quarterTurns: 0 as const },
    recolour: null,
  };
  const recipe = { inputs: [replacement, original[1]!, added] };
  const changed = setArtworkSourceRecipe(source, "still", recipe);
  ok(changed.ok);
  const roofNote = changed.text.indexOf("# roof note");
  const replacementFile = changed.text.indexOf("Art/replacement.png");
  const doorNote = changed.text.indexOf("# door note");
  ok(roofNote >= 0 && replacementFile > roofNote && replacementFile < doorNote);
  const parsed = readArtworkSource(changed.text);
  ok(parsed.ok);
  deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
});

void test("quoted hash filenames are not mistaken for YAML comments", () => {
  const source = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace(
      "    recipe: null\n    overrides: []",
      `    recipe:
      inputs:
        - sample: {file: "Art/shared #1.png", rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
        - sample: {file: "Art/shared #1.png", rect: [0, 0, 2, 2]}
          offset: [1, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
    overrides: []`,
    );
  const before = readArtworkSource(source);
  ok(before.ok);
  const survivor = before.artwork.frames[0]?.recipe?.inputs[1];
  ok(survivor);
  const recipe = { inputs: [{ ...survivor, offset: [2, 0] as const }] };
  const changed = setArtworkSourceRecipe(source, "still", recipe);
  ok(changed.ok);
  const parsed = readArtworkSource(changed.text);
  ok(parsed.ok);
  deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
});

void test("dedented comments on ambiguous duplicate inputs refuse rather than disappear", () => {
  const source = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace(
      "    recipe: null\n    overrides: []",
      `    recipe:
      inputs:
        - sample: {file: Art/shared.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
# NOTE AT ZERO
        - sample: {file: Art/shared.png, rect: [0, 0, 2, 2]}
          offset: [1, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
    overrides: []`,
    );
  const before = readArtworkSource(source);
  ok(before.ok);
  const survivor = before.artwork.frames[0]?.recipe?.inputs[1];
  ok(survivor);
  const recipe = { inputs: [{ ...survivor, offset: [2, 0] as const }] };
  const changed = setArtworkSourceRecipe(source, "still", recipe);
  equal(changed.ok, false);
});

void test("a moved root item keeps a dedented owned comment", () => {
  const source = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace(
      "    recipe: null\n    overrides: []",
      `    recipe:
      inputs:
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
# KEEP NOTE FOR DOOR
        - sample: {file: Art/door.png, rect: [0, 0, 2, 2]}
          offset: [1, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
        - sample: {file: Art/fence.png, rect: [0, 0, 2, 2]}
          offset: [2, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
    overrides: []`,
    );
  const before = readArtworkSource(source);
  ok(before.ok);
  const inputs = before.artwork.frames[0]?.recipe?.inputs;
  ok(inputs);
  const recipe = { inputs: [inputs[1]!, inputs[0]!, inputs[2]!] };
  const changed = setArtworkSourceRecipe(source, "still", recipe);
  ok(changed.ok);
  const note = changed.text.indexOf("# KEEP NOTE FOR DOOR");
  const door = changed.text.indexOf("Art/door.png");
  const roof = changed.text.indexOf("Art/roof.png");
  ok(note >= 0 && note < door && door < roof);
  const parsed = readArtworkSource(changed.text);
  ok(parsed.ok);
  deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
});

void test("flow item comments stay with their parser-owned item on removal and reorder", () => {
  const source = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace(
      "    recipe: null\n    overrides: []",
      `    recipe:
      inputs:
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: [
            {from: [0, 0, 0], to: [1, 1, 1]}, # INLINE A
            {from: [2, 2, 2], to: [3, 3, 3]},
            {from: [4, 4, 4], to: [5, 5, 5]}
          ]
    overrides: []`,
    );
  const before = readArtworkSource(source);
  ok(before.ok);
  const input = before.artwork.frames[0]?.recipe?.inputs[0];
  if (input == null || !("recolour" in input) || input.recolour == null) throw new Error("Expected recolour input");
  const original = input.recolour;
  const recolourInput = { ...input, recolour: original };
  const cases = [
    {
      colours: [original[0]!, original[2]!],
      expectedLead: 0,
      commentSource: source.replace(
        "            {from: [2, 2, 2], to: [3, 3, 3]},",
        "            # LEADING B\n            {from: [2, 2, 2], to: [3, 3, 3]},",
      ),
    },
    {
      colours: [original[1]!, original[0]!],
      expectedLead: 1,
      commentSource: source.replace(
        "            {from: [2, 2, 2], to: [3, 3, 3]},",
        "            # LEADING B\n            {from: [2, 2, 2], to: [3, 3, 3]}, # INLINE B",
      ),
    },
  ] as const;
  for (const { colours, commentSource, expectedLead } of cases) {
    const changed = setArtworkSourceRecipe(commentSource, "still", { inputs: [{ ...recolourInput, recolour: colours }] });
    ok(changed.ok);
    equal(changed.text.split("# INLINE A").length - 1, 1);
    equal(changed.text.split("# LEADING B").length - 1, expectedLead);
    const parsed = readArtworkSource(changed.text);
    ok(parsed.ok);
    const parsedInput = parsed.artwork.frames[0]?.recipe?.inputs[0];
    if (parsedInput == null || !("recolour" in parsedInput)) throw new Error("Expected recolour input");
    if (expectedLead > 0) {
      const yaml = parseDocument(changed.text);
      const palette = yaml.getIn(["frames", 0, "recipe", "inputs", 0, "recolour"], true);
      if (!isSeq(palette)) throw new Error("Expected flow palette");
      equal((palette.items[0] as { comment?: string | null } | undefined)?.comment?.trim(), "INLINE B");
      equal((palette.items[1] as { comment?: string | null } | undefined)?.comment?.trim(), "INLINE A");
    }
    deepEqual(parsedInput.recolour, colours);
  }
});

void test("flow item deletion preserves a retained inline note with LF and CRLF", () => {
  for (const newline of ["\n", "\r\n"] as const) {
    const source = SOURCE
      .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
      .replace(
        "    recipe: null\n    overrides: []",
        `    recipe:
      inputs:
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: [
            {from: [0, 0, 0], to: [1, 1, 1]}, # INLINE A
            # LEAD B
            {from: [2, 2, 2], to: [3, 3, 3]},
            {from: [4, 4, 4], to: [5, 5, 5]}
          ]
    overrides: []`,
      )
      .replace(/\n/g, newline);
    const before = readArtworkSource(source);
    ok(before.ok);
    const input = before.artwork.frames[0]?.recipe?.inputs[0];
    if (input == null || !("recolour" in input) || input.recolour == null) throw new Error("Expected recolour input");
    const colours = [input.recolour[0]!, input.recolour[2]!];
    const changed = setArtworkSourceRecipe(source, "still", { inputs: [{ ...input, recolour: colours }] });
    ok(changed.ok);
    equal(changed.text.split("# INLINE A").length - 1, 1);
    equal(changed.text.split("# LEAD B").length - 1, 0);
    const parsed = readArtworkSource(changed.text);
    ok(parsed.ok);
    const parsedInput = parsed.artwork.frames[0]?.recipe?.inputs[0];
    if (parsedInput == null || !("recolour" in parsedInput)) throw new Error("Expected recolour input");
    deepEqual(parsedInput.recolour, colours);
  }
});

void test("a first flow item keeps its opener-owned note when reordered", () => {
  const source = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace(
      "    recipe: null\n    overrides: []",
      `    recipe:
      inputs:
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: [ # INTRO FOR A
            {from: [0, 0, 0], to: [1, 1, 1]},
            {from: [2, 2, 2], to: [3, 3, 3]},
            {from: [4, 4, 4], to: [5, 5, 5]}
          ]
    overrides: []`,
    );
  const before = readArtworkSource(source);
  ok(before.ok);
  const input = before.artwork.frames[0]?.recipe?.inputs[0];
  if (input == null || !("recolour" in input) || input.recolour == null) throw new Error("Expected recolour input");
  const colours = [input.recolour[1]!, input.recolour[0]!];
  const changed = setArtworkSourceRecipe(source, "still", { inputs: [{ ...input, recolour: colours }] });
  ok(changed.ok);
  equal(changed.text.split("# INTRO FOR A").length - 1, 1);
  const parsed = readArtworkSource(changed.text);
  ok(parsed.ok);
  const parsedInput = parsed.artwork.frames[0]?.recipe?.inputs[0];
  if (parsedInput == null || !("recolour" in parsedInput)) throw new Error("Expected recolour input");
  deepEqual(parsedInput.recolour, colours);
});

void test("flow deletion preserves collection-tail notes and the next item's indentation", () => {
  for (const newline of ["\n", "\r\n"] as const) {
    const source = SOURCE
      .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
      .replace(
        "    recipe: null\n    overrides: []",
        `    recipe:
      inputs:
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: [
            {from: [0, 0, 0], to: [1, 1, 1]},
            {from: [2, 2, 2], to: [3, 3, 3]},
            {from: [4, 4, 4], to: [5, 5, 5]},
            # KEEP TAIL NOTE
          ]
    overrides: []`,
      )
      .replace(/\n/g, newline);
    const before = readArtworkSource(source);
    ok(before.ok);
    const input = before.artwork.frames[0]?.recipe?.inputs[0];
    if (input == null || !("recolour" in input) || input.recolour == null) throw new Error("Expected recolour input");
    const colours = [input.recolour[0]!, input.recolour[1]!];
    const changed = setArtworkSourceRecipe(source, "still", { inputs: [{ ...input, recolour: colours }] });
    ok(changed.ok);
    equal(changed.text.split("# KEEP TAIL NOTE").length - 1, 1);
    const parsed = readArtworkSource(changed.text);
    ok(parsed.ok);
    const parsedInput = parsed.artwork.frames[0]?.recipe?.inputs[0];
    if (parsedInput == null || !("recolour" in parsedInput)) throw new Error("Expected recolour input");
    deepEqual(parsedInput.recolour, colours);
  }
});

void test("a nested flow palette with inline notes keeps a valid enclosing flow map", () => {
  const source = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace(
      "    recipe: null\n    overrides: []",
      `    recipe:
      inputs:
        - {sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}, offset: [0, 0], transform: {flipX: false, quarterTurns: 0}, recolour: [{from: [0, 0, 0], to: [1, 1, 1]},
            {from: [2, 2, 2], to: [3, 3, 3]}, # KEEP NOTE B
            {from: [4, 4, 4], to: [5, 5, 5]}]}
        # DOOR INPUT NOTE
        - sample: {file: Art/door.png, rect: [0, 0, 2, 2]}
          offset: [1, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
    overrides: []`,
    );
  const recipe = {
    inputs: [{
      sample: { file: "Art/roof.png", rect: [0, 0, 2, 2] as const },
      offset: [0, 0] as const,
      transform: { flipX: false, quarterTurns: 0 as const },
      recolour: [
        { from: [4, 4, 4] as const, to: [5, 5, 5] as const },
        { from: [2, 2, 2] as const, to: [3, 3, 3] as const },
      ],
    }, {
      sample: { file: "Art/door.png", rect: [0, 0, 2, 2] as const },
      offset: [1, 0] as const,
      transform: { flipX: false, quarterTurns: 0 as const },
      recolour: null,
    }],
  };
  const changed = setArtworkSourceRecipe(source, "still", recipe);
  ok(changed.ok);
  ok(changed.text.includes("# KEEP NOTE B"));
  ok(changed.text.includes("# DOOR INPUT NOTE"));
  const parsed = readArtworkSource(changed.text);
  ok(parsed.ok);
  deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
});

void test("a flow palette keeps a collection-level comment after its trailing comma", () => {
  const source = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace(
      "    recipe: null\n    overrides: []",
      `    recipe:
      inputs:
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: [
            {from: [0, 0, 0], to: [1, 1, 1]},
            {from: [2, 2, 2], to: [3, 3, 3]},
            {from: [4, 4, 4], to: [5, 5, 5]} # C ITEM NOTE
            , # PALETTE NOTE ONE

            # PALETTE NOTE TWO
          ]
    overrides: []`,
    );
  const before = readArtworkSource(source);
  ok(before.ok);
  const original = before.artwork.frames[0]?.recipe?.inputs[0];
  if (original == null || !("recolour" in original) || original.recolour == null) throw new Error("Expected recolour input");
  const originalRecolour = original.recolour;
  const variants: { recolour: typeof originalRecolour; expectedItemNote: boolean }[] = [
    { recolour: [originalRecolour[0]!, originalRecolour[1]!], expectedItemNote: false },
    { recolour: [originalRecolour[2]!, originalRecolour[1]!], expectedItemNote: true },
    { recolour: [originalRecolour[2]!, originalRecolour[1]!, { from: [9, 9, 9], to: [8, 8, 8] }], expectedItemNote: true },
  ];
  for (const { recolour, expectedItemNote } of variants) {
    const recipe: NonNullable<ArtworkSource["frames"][number]["recipe"]> = { inputs: [{ ...original, recolour }] };
    const changed = setArtworkSourceRecipe(source, "still", recipe);
    ok(changed.ok);
    equal(changed.text.split("# PALETTE NOTE ONE").length - 1, 1);
    equal(changed.text.split("# PALETTE NOTE TWO").length - 1, 1);
    equal(changed.text.split("# C ITEM NOTE").length - 1, expectedItemNote ? 1 : 0);
    ok(changed.text.includes("# PALETTE NOTE ONE\n\n"));
    const parsed = readArtworkSource(changed.text);
    ok(parsed.ok);
    const yaml = parseDocument(changed.text);
    const palette = yaml.getIn(["frames", 0, "recipe", "inputs", 0, "recolour"], true);
    if (!isSeq(palette)) throw new Error("Expected flow palette");
    if (expectedItemNote) {
      equal((palette.items[0] as { comment?: string | null } | undefined)?.comment?.trim(), "C ITEM NOTE");
      equal((palette.items[1] as { comment?: string | null } | undefined)?.comment, undefined);
    }
    ok(palette.comment?.includes("PALETTE NOTE ONE"));
    deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
  }
});
void test("replacing a compact nested flow palette keeps the next block input note", () => {
  const source = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace(
      "    recipe: null\n    overrides: []",
      `    recipe:
      inputs:
        - {sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}, offset: [0, 0], transform: {flipX: false, quarterTurns: 0}, recolour: [{from: [0, 0, 0], to: [1, 1, 1]}, {from: [2, 2, 2], to: [3, 3, 3]}]}
        # DOOR INPUT NOTE
        - sample: {file: Art/door.png, rect: [0, 0, 2, 2]}
          offset: [1, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
    overrides: []`,
    );
  const recipe = {
    inputs: [{
      sample: { file: "Art/roof.png", rect: [0, 0, 2, 2] as const },
      offset: [0, 0] as const,
      transform: { flipX: false, quarterTurns: 0 as const },
      recolour: [{ from: [4, 4, 4] as const, to: [5, 5, 5] as const }],
    }, {
      sample: { file: "Art/door.png", rect: [0, 0, 2, 2] as const },
      offset: [1, 0] as const,
      transform: { flipX: false, quarterTurns: 0 as const },
      recolour: null,
    }],
  };
  const changed = setArtworkSourceRecipe(source, "still", recipe);
  ok(changed.ok);
  ok(changed.text.includes("# DOOR INPUT NOTE"));
  const parsed = readArtworkSource(changed.text);
  ok(parsed.ok);
  deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
});
void test("ambiguous edits of duplicate-sample inputs refuse rather than drop either note", () => {
  const source = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace(
      "    recipe: null\n    overrides: []",
      `    recipe:
      inputs:
        # first duplicate note
        - sample: {file: Art/shared.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
        # second duplicate note
        - sample: {file: Art/shared.png, rect: [0, 0, 2, 2]}
          offset: [1, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
    overrides: []`,
    );
  const before = readArtworkSource(source);
  ok(before.ok);
  const survivor = before.artwork.frames[0]?.recipe?.inputs[1];
  ok(survivor);
  const recipe = {
    inputs: [{
      ...survivor,
      offset: [2, 0] as const,
    }],
  };
  const changed = setArtworkSourceRecipe(source, "still", recipe);
  equal(changed.ok, false);
});

for (const [label, order] of [
  ["reverse", [3, 2, 1, 0]],
  ["grow after reorder", [1, 0, 2, 3, -1]],
  ["middle insertion", [0, -1, 1, 2, 3]],
] as const) {
  void test(`reordering and growing root inputs preserves each note (${label})`, () => {
    const source = SOURCE
      .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
      .replace(
        "    recipe: null\n    overrides: []",
        `    recipe:
      inputs:
        # roof note
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
        # door note
        - sample: {file: Art/door.png, rect: [0, 0, 2, 2]}
          offset: [1, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
        # fence note
        - sample: {file: Art/fence.png, rect: [0, 0, 2, 2]}
          offset: [2, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
        # wall note
        - sample: {file: Art/wall.png, rect: [0, 0, 2, 2]}
          offset: [3, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
    overrides: []`,
      );
    const before = readArtworkSource(source);
    ok(before.ok);
    const original = before.artwork.frames[0]?.recipe?.inputs;
    ok(original);
    const added = {
      sample: { file: "Art/new.png", rect: [0, 0, 2, 2] as const },
      offset: [4, 0] as const,
      transform: { flipX: false, quarterTurns: 0 as const },
      recolour: null,
    };
    const inputs = order.map((index) => index < 0 ? added : original[index]!);
    const recipe = { inputs };
    const changed = setArtworkSourceRecipe(source, "still", recipe);
    ok(changed.ok);
    for (const [note, file] of [
      ["door note", "Art/door.png"],
      ["roof note", "Art/roof.png"],
      ["fence note", "Art/fence.png"],
      ["wall note", "Art/wall.png"],
    ] as const) {
      if (!inputs.some((input) => "file" in input.sample && input.sample.file === file)) continue;
      const noteStart = changed.text.indexOf(`# ${note}`);
      const noteEnd = noteStart + `# ${note}`.length;
      const nextLineStart = changed.text.indexOf("\n", noteEnd) + 1;
      const nextLineEnd = changed.text.indexOf("\n", nextLineStart);
      ok(changed.text.slice(nextLineStart, nextLineEnd).includes(file));
    }
    const parsed = readArtworkSource(changed.text);
    ok(parsed.ok);
    deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
  });
}

void test("reordering a compact inline flow palette expands with valid indentation", () => {
  const source = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace(
      "    recipe: null\n    overrides: []",
      `    recipe:
      inputs:
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: [{from: [0, 0, 0], to: [1, 1, 1]}, {from: [2, 2, 2], to: [3, 3, 3]}, {from: [4, 4, 4], to: [5, 5, 5]}]
    overrides: []`,
    );
  const color = (from: number, to: number) => ({
    from: [from, from, from] as const,
    to: [to, to, to] as const,
  });
  const recipe = {
    inputs: [{
      sample: { file: "Art/roof.png", rect: [0, 0, 2, 2] as const },
      offset: [0, 0] as const,
      transform: { flipX: false, quarterTurns: 0 as const },
      recolour: [color(4, 5), color(2, 3)],
    }],
  };
  const changed = setArtworkSourceRecipe(source, "still", recipe);
  ok(changed.ok);
  const parsed = readArtworkSource(changed.text);
  ok(parsed.ok);
  deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
});

void test("reordered recipe inputs save in the exact requested order", () => {
  const source = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace(
      "    recipe: null\n    overrides: []",
      `    recipe:
      inputs:
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
        - sample: {file: Art/door.png, rect: [0, 0, 2, 2]}
          offset: [1, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
        - sample: {file: Art/fence.png, rect: [0, 0, 2, 2]}
          offset: [2, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
        - sample: {file: Art/wall.png, rect: [0, 0, 2, 2]}
          offset: [3, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
    overrides: []`,
    );
  const input = (file: string, x: number) => ({
    sample: { file, rect: [0, 0, 2, 2] as const },
    offset: [x, 0] as const,
    transform: { flipX: false, quarterTurns: 0 as const },
    recolour: null,
  });
  const recipe = { inputs: [input("Art/fence.png", 2), input("Art/roof.png", 0)] };
  const changed = setArtworkSourceRecipe(source, "still", recipe);
  ok(changed.ok);
  const parsed = readArtworkSource(changed.text);
  ok(parsed.ok);
  deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
});

for (const [label, newline] of [["LF", "\n"], ["CRLF", "\r\n"]] as const) {
  void test(`shrinking block inputs preserves a blank-separated comment with its ${label} survivor`, () => {
    const source = SOURCE
      .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
      .replace(
        "    recipe: null\n    overrides: []",
        `    recipe:
      inputs:
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
        # Keep this note for the next input

        - sample: {file: Art/door.png, rect: [0, 0, 2, 2]}
          offset: [1, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
        - sample: {file: Art/fence.png, rect: [0, 0, 2, 2]}
          offset: [2, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
    overrides: []`,
      )
      .replaceAll("\n", newline);
    const recipe = {
      inputs: [
        { sample: { file: "Art/door.png", rect: [0, 0, 2, 2] as const }, offset: [1, 0] as const, transform: { flipX: false, quarterTurns: 0 as const }, recolour: null },
        { sample: { file: "Art/fence.png", rect: [0, 0, 2, 2] as const }, offset: [2, 0] as const, transform: { flipX: false, quarterTurns: 0 as const }, recolour: null },
      ],
    };
    const changed = setArtworkSourceRecipe(source, "still", recipe);
    ok(changed.ok);
    ok(changed.text.includes(`# Keep this note for the next input${newline}${newline}`));
    const parsed = readArtworkSource(changed.text);
    ok(parsed.ok);
    deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
  });
}

void test("removing a following input keeps the preceding input's deeper comment", () => {
  const source = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace(
      "    recipe: null\n    overrides: []",
      `    recipe:
      inputs:
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour:
            - from: [0, 0, 0]
              to: [1, 1, 1]
              # ROOF INPUT DETAIL
            # END OF ROOF INPUT
        # START OF DOOR INPUT
        - sample: {file: Art/door.png, rect: [0, 0, 2, 2]}
          offset: [1, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
    overrides: []`,
    );
  const recipe = {
    inputs: [{
      sample: { file: "Art/roof.png", rect: [0, 0, 2, 2] as const },
      offset: [0, 0] as const,
      transform: { flipX: false, quarterTurns: 0 as const },
      recolour: null,
    }],
  };
  const changed = setArtworkSourceRecipe(source, "still", recipe);
  ok(changed.ok);
  ok(changed.text.includes("# END OF ROOF INPUT"));
  ok(changed.text.includes("# ROOF INPUT DETAIL"));
  equal(changed.text.includes("# START OF DOOR INPUT"), false);
  const parsed = readArtworkSource(changed.text);
  ok(parsed.ok);
  deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
});

void test("appending a block recipe input does not add an extra blank line", () => {
  const source = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace(
      "    recipe: null\n    overrides: []",
      `    recipe:
      inputs:
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
    overrides: []`,
    );
  const recipe = {
    inputs: [
      { sample: { file: "Art/roof.png", rect: [0, 0, 2, 2] as const }, offset: [0, 0] as const, transform: { flipX: false, quarterTurns: 0 as const }, recolour: null },
      { sample: { file: "Art/door.png", rect: [0, 0, 2, 2] as const }, offset: [1, 0] as const, transform: { flipX: false, quarterTurns: 0 as const }, recolour: null },
    ],
  };
  const changed = setArtworkSourceRecipe(source, "still", recipe);
  ok(changed.ok);
  const appendedItem = changed.text.indexOf('"file":"Art/door.png"');
  ok(appendedItem >= 0);
  const appendedLine = changed.text.lastIndexOf("\n", appendedItem);
  const priorLineStart = changed.text.lastIndexOf("\n", appendedLine - 1) + 1;
  ok(changed.text.slice(priorLineStart, appendedLine).includes("recolour: null"));
  const overrides = changed.text.indexOf("    overrides: []");
  ok(overrides >= 0);
  const parsed = readArtworkSource(changed.text);
  ok(parsed.ok);
  deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
});

for (const [label, recolour] of [
  ["block", `recolour:
            # NOTE FOR FIRST
            - from: [0, 0, 0]
              to: [1, 1, 1]
            # NOTE FOR SECOND
            - from: [2, 2, 2]
              to: [3, 3, 3]
            # NOTE FOR THIRD
            - from: [4, 4, 4]
              to: [5, 5, 5]`],
  ["flow", `recolour: [
            # NOTE FOR FIRST
            {from: [0, 0, 0], to: [1, 1, 1]},
            # NOTE FOR SECOND
            {from: [2, 2, 2], to: [3, 3, 3]},
            # NOTE FOR THIRD
            {from: [4, 4, 4], to: [5, 5, 5]}
          ]`],
] as const) {
  void test(`clearing a three-entry ${label} recolour preserves only notes, not old entries`, () => {
    const source = SOURCE
      .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
      .replace(
        "    recipe: null\n    overrides: []",
        `    recipe:
      inputs:
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          ${recolour}
    overrides: []`,
      );
    const recipe = {
      inputs: [{
        sample: { file: "Art/roof.png", rect: [0, 0, 2, 2] as const },
        offset: [0, 0] as const,
        transform: { flipX: false, quarterTurns: 0 as const },
        recolour: null,
      }],
    };
    const changed = setArtworkSourceRecipe(source, "still", recipe);
    ok(changed.ok);
    for (const note of ["FIRST", "SECOND", "THIRD"]) ok(changed.text.includes(`# NOTE FOR ${note}`));
    equal(changed.text.includes("from:"), false);
    const parsed = readArtworkSource(changed.text);
    ok(parsed.ok);
    deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
  });
}

for (const [label, newline] of [["LF", "\n"], ["CRLF", "\r\n"]] as const) {
  for (const keepDoor of [true, false]) {
    void test(`reordering a shortened nested palette preserves comments and item boundaries (${label}, keep door: ${keepDoor})`, () => {
      const source = SOURCE
        .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
        .replace(
          "    recipe: null\n    overrides: []",
          `    recipe:
      inputs:
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour:
            # NOTE FOR FIRST COLOR
            - from: [0, 0, 0] # FIRST INLINE
              to: [1, 1, 1]
            # NOTE FOR SECOND COLOR
            - from: [2, 2, 2]
              to: [3, 3, 3]
            # NOTE FOR THIRD COLOR
            - from: [4, 4, 4] # THIRD INLINE
              to: [5, 5, 5]
              # ROOF PALETTE DETAIL
        # DOOR INPUT NOTE
        - sample: {file: Art/door.png, rect: [0, 0, 2, 2]}
          offset: [1, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
    overrides: []`,
        )
        .replaceAll("\n", newline);
      const roof = {
        sample: { file: "Art/roof.png", rect: [0, 0, 2, 2] as const },
        offset: [0, 0] as const,
        transform: { flipX: false, quarterTurns: 0 as const },
        recolour: [
          { from: [4, 4, 4] as const, to: [5, 5, 5] as const },
          { from: [0, 0, 0] as const, to: [1, 1, 1] as const },
        ],
      };
      const door = {
        sample: { file: "Art/door.png", rect: [0, 0, 2, 2] as const },
        offset: [1, 0] as const,
        transform: { flipX: false, quarterTurns: 0 as const },
        recolour: null,
      };
      const recipe = { inputs: keepDoor ? [roof, door] : [roof] };
      const changed = setArtworkSourceRecipe(source, "still", recipe);
      ok(changed.ok);
      const firstNote = changed.text.indexOf("# NOTE FOR FIRST COLOR");
      const firstColor = changed.text.indexOf("from: [0, 0, 0]");
      const thirdNote = changed.text.indexOf("# NOTE FOR THIRD COLOR");
      const thirdColor = changed.text.indexOf("from: [4, 4, 4]");
      ok(firstNote >= 0 && firstColor > firstNote);
      ok(thirdNote >= 0 && thirdColor > thirdNote);
      equal(changed.text.includes("# NOTE FOR SECOND COLOR"), false);
      const firstInline = changed.text.indexOf("# FIRST INLINE");
      const thirdInline = changed.text.indexOf("# THIRD INLINE");
      ok(firstInline > changed.text.lastIndexOf("from: [0, 0, 0]", firstInline));
      ok(thirdInline > changed.text.lastIndexOf("from: [4, 4, 4]", thirdInline));
      const roofDetail = changed.text.indexOf("# ROOF PALETTE DETAIL");
      const thirdColorEnd = changed.text.indexOf("to: [5, 5, 5]") + "to: [5, 5, 5]".length;
      ok(roofDetail > thirdColorEnd && roofDetail < firstNote);
      equal(changed.text.includes("# DOOR INPUT NOTE"), keepDoor);
      const parsed = readArtworkSource(changed.text);
      ok(parsed.ok);
      deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
    });
  }
}

void test("reordering a flow palette retains trailing comments with moved items", () => {
  const source = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace(
      "    recipe: null\n    overrides: []",
      `    recipe:
      inputs:
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: [
            # NOTE FOR FIRST
            {from: [0, 0, 0], to: [1, 1, 1]},
            # NOTE FOR SECOND
            {from: [2, 2, 2], to: [3, 3, 3]},
            # NOTE FOR THIRD
            {from: [4, 4, 4], to: [5, 5, 5]}
            # TRAILING THIRD NOTE
          ]
    overrides: []`,
    );
  const first = { from: [0, 0, 0] as const, to: [1, 1, 1] as const };
  const third = { from: [4, 4, 4] as const, to: [5, 5, 5] as const };
  const recipe = {
    inputs: [{
      sample: { file: "Art/roof.png", rect: [0, 0, 2, 2] as const },
      offset: [0, 0] as const,
      transform: { flipX: false, quarterTurns: 0 as const },
      recolour: [third, first],
    }],
  };
  const changed = setArtworkSourceRecipe(source, "still", recipe);
  ok(changed.ok);
  const thirdValueEnd = changed.text.indexOf('"to":[5,5,5]}') + '"to":[5,5,5]}'.length;
  const trailingNote = changed.text.indexOf("# TRAILING THIRD NOTE");
  const firstNote = changed.text.indexOf("# NOTE FOR FIRST");
  ok(trailingNote > thirdValueEnd && trailingNote < firstNote);
  equal(changed.text.includes("# NOTE FOR SECOND"), false);
  const parsed = readArtworkSource(changed.text);
  ok(parsed.ok);
  deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
});

void test("shrinking a multiline flow palette keeps notes and closing-bracket indentation", () => {
  const source = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace(
      "    recipe: null\n    overrides: []",
      `    recipe:
      inputs:
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: [
            # NOTE FOR FIRST
            {from: [0, 0, 0], to: [1, 1, 1]},
            # NOTE FOR SECOND
            {from: [2, 2, 2], to: [3, 3, 3]},
            # NOTE FOR THIRD
            {from: [4, 4, 4], to: [5, 5, 5]}
          ]
    overrides: []`,
    );
  const recipe = {
    inputs: [{
      sample: { file: "Art/roof.png", rect: [0, 0, 2, 2] as const },
      offset: [0, 0] as const,
      transform: { flipX: false, quarterTurns: 0 as const },
      recolour: [
        { from: [0, 0, 0] as const, to: [1, 1, 1] as const },
        { from: [2, 2, 2] as const, to: [3, 3, 3] as const },
      ],
    }],
  };
  const changed = setArtworkSourceRecipe(source, "still", recipe);
  ok(changed.ok);
  ok(changed.text.includes("# NOTE FOR FIRST"));
  ok(changed.text.includes("# NOTE FOR SECOND"));
  equal(changed.text.includes("# NOTE FOR THIRD"), false);
  ok(changed.text.includes("          ]"));
  const parsed = readArtworkSource(changed.text);
  ok(parsed.ok);
  deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
});

void test("shrinking a flow recolour list keeps the note attached to the retained colour", () => {
  const source = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace(
      "    recipe: null\n    overrides: []",
      `    recipe:
      inputs:
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: [
            {from: [0, 0, 0], to: [1, 1, 1]},
            # Note before retained colour
            {from: [2, 2, 2], to: [3, 3, 3]},
            {from: [4, 4, 4], to: [5, 5, 5]}
          ]
    overrides: []`,
    );
  const recipe = {
    inputs: [{
      sample: { file: "Art/roof.png", rect: [0, 0, 2, 2] as const },
      offset: [0, 0] as const,
      transform: { flipX: false, quarterTurns: 0 as const },
      recolour: [{ from: [2, 2, 2] as const, to: [3, 3, 3] as const }],
    }],
  };
  const changed = setArtworkSourceRecipe(source, "still", recipe);
  ok(changed.ok);
  ok(changed.text.includes("# Note before retained colour"));
  const parsed = readArtworkSource(changed.text);
  ok(parsed.ok);
  deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
});

void test("changing a retained block recolour and removing later inputs keeps sibling boundaries", () => {
  const source = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace(
      "    recipe: null\n    overrides: []",
      `    recipe:
      inputs:
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour:
            - from: [0, 0, 0]
              to:
                - 1
                - 2
                - 3
              # trailing recolour note
        - sample: {file: Art/roof.png, rect: [1, 0, 2, 2]}
          offset: [1, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
        - sample: {file: Art/roof.png, rect: [2, 0, 2, 2]}
          offset: [2, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
    overrides: []`,
    );
  const recipe = {
    inputs: [{
      sample: { file: "Art/roof.png", rect: [0, 0, 2, 2] as const },
      offset: [0, 0] as const,
      transform: { flipX: false, quarterTurns: 0 as const },
      recolour: null,
    }],
  };
  const changed = setArtworkSourceRecipe(source, "still", recipe);
  ok(changed.ok);
  ok(changed.text.includes("    overrides: []"));
  const parsed = readArtworkSource(changed.text);
  ok(parsed.ok);
  deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
});

void test("removing commented middle and final inputs does not overlap sibling fields", () => {
  const source = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace(
      "    recipe: null\n    overrides: []",
      `    recipe:
      inputs:
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
        - sample: {file: Art/roof.png, rect: [1, 0, 2, 2]}
          offset: [1, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null # inline note
          # standalone note
        - sample: {file: Art/roof.png, rect: [2, 0, 2, 2]}
          offset: [2, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
    overrides: []`,
    );
  const recipe = {
    inputs: [{
      sample: { file: "Art/roof.png", rect: [0, 0, 2, 2] as const },
      offset: [0, 0] as const,
      transform: { flipX: false, quarterTurns: 0 as const },
      recolour: null,
    }],
  };
  const changed = setArtworkSourceRecipe(source, "still", recipe);
  ok(changed.ok);
  ok(changed.text.includes("    overrides: []"));
  const parsed = readArtworkSource(changed.text);
  ok(parsed.ok);
  deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
  equal(changed.text.includes("# inline note"), false);
  equal(changed.text.includes("# standalone note"), false);
});

for (const [label, newline] of [["LF", "\n"], ["CRLF", "\r\n"]] as const) {
  void test(`populating a bare recolour and appending an input preserves ${label} YAML`, () => {
    const source = SOURCE
      .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
      .replace(
        "    recipe: null\n    overrides: []",
        `    recipe:
      inputs:
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour:
    overrides: []`,
      )
      .replaceAll("\n", newline);
    const recipe = {
      inputs: [
        {
          sample: { file: "Art/roof.png", rect: [0, 0, 2, 2] as const },
          offset: [0, 0] as const,
          transform: { flipX: false, quarterTurns: 0 as const },
          recolour: [{ from: [0, 0, 0] as const, to: [255, 0, 0] as const }],
        },
        {
          sample: { file: "Art/roof.png", rect: [1, 0, 2, 2] as const },
          offset: [1, 0] as const,
          transform: { flipX: false, quarterTurns: 0 as const },
          recolour: [{ from: [0, 0, 0] as const, to: [0, 255, 0] as const }],
        },
      ],
    };
    const changed = setArtworkSourceRecipe(source, "still", recipe);
    ok(changed.ok);
    const parsed = readArtworkSource(changed.text);
    ok(parsed.ok);
    deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
    equal(changed.text.includes("\r\n"), label === "CRLF");
  });
}

for (const [label, suffix] of [
  ["inline recolour comment", " # Keep this note"],
  ["standalone trailing comment", "\n        # Keep this note"],
] as const) {
  void test(`appending a block recipe input preserves a ${label}`, () => {
    const source = SOURCE
      .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
      .replace(
        "    recipe: null\n    overrides: []",
        `    recipe:
      inputs:
        - sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null${suffix}
    overrides: []`,
      );
    const recipe = {
      inputs: [
        {
          sample: { file: "Art/roof.png", rect: [0, 0, 2, 2] as const },
          offset: [0, 0] as const,
          transform: { flipX: false, quarterTurns: 0 as const },
          recolour: null,
        },
        {
          sample: { file: "Art/roof.png", rect: [1, 0, 2, 2] as const },
          offset: [1, 0] as const,
          transform: { flipX: false, quarterTurns: 0 as const },
          recolour: [{ from: [0, 0, 0] as const, to: [0, 255, 0] as const }],
        },
      ],
    };
    const changed = setArtworkSourceRecipe(source, "still", recipe);
    ok(changed.ok);
    ok(changed.text.includes(suffix.trim()));
    const parsed = readArtworkSource(changed.text);
    ok(parsed.ok);
    deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
  });
}

void test("replacing a block recipe keeps its following sibling on a separate YAML line", () => {
  const pre2 = SOURCE
    .replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2")
    .replace(
      "    recipe: null\n    overrides: []",
      "    recipe:\n      inputs:\n        - {sample: {file: Art/roof.png, rect: [0, 0, 2, 2]}, offset: [0, 0], transform: {flipX: false, quarterTurns: 0}, recolour: null}\n    overrides: []",
    );
  const recipe = {
    inputs: [{
      sample: { file: "Art/roof.png", rect: [0, 0, 2, 2] as const },
      offset: [0, 0] as const,
      transform: { flipX: false, quarterTurns: 0 as const },
      recolour: [{ from: [1, 2, 3] as const, to: [4, 5, 6] as const }],
    }],
  };
  const changed = setArtworkSourceRecipe(pre2, "still", recipe);
  ok(changed.ok);
  const parsed = readArtworkSource(changed.text);
  ok(parsed.ok);
  deepEqual(parsed.artwork.frames[0]?.recipe, recipe);
  deepEqual(parsed.artwork.frames[0]?.overrides, []);
});

void test("pre.2 source-free writes retain the selected version", () => {
  const pre2 = SOURCE.replace("version: 1.0.0-pre.1", "version: 1.0.0-pre.2");
  const parsed = readArtworkSource(pre2);
  ok(parsed.ok);
  const written = writeArtworkSource(parsed.artwork);
  ok(written.ok);
  const roundTrip = readArtworkSource(written.text);
  ok(roundTrip.ok);
  equal(roundTrip.artwork.version, "1.0.0-pre.2");
});

void test("recipe samples are the approved managed and raster references directly under sample", () => {
  const authored = SOURCE.replace("recipe: null", `recipe:
      inputs:
        - sample: {source: art/pond.tkrart, frame: ripple-01, region: bank}
          offset: [0, 0]
        - sample: {file: art/imported/odd-grid.png, rect: [0, 0, 4, 4]}
          offset: [1, 2]`);
  const result = readArtworkSource(authored);
  ok(result.ok);
  deepEqual(result.artwork.frames[0]?.recipe, {
    inputs: [
      { sample: { source: "art/pond.tkrart", frame: "ripple-01", region: "bank" }, offset: [0, 0] },
      { sample: { file: "art/imported/odd-grid.png", rect: [0, 0, 4, 4] }, offset: [1, 2] },
    ],
  });
  deepEqual(artworkSourceReferences(result.artwork).map((reference) => [reference.kind, reference.path, reference.field]), [
    ["payload", PNG, "frames[0].cels[0].png"],
    ["source", "art/pond.tkrart", "frames[0].recipe.inputs[0].sample"],
    ["raster", "art/imported/odd-grid.png", "frames[0].recipe.inputs[1].sample"],
  ]);
});

void test("recipe samples reject managed and raster wrappers, mixed shapes and malformed references", () => {
  for (const sample of [
    "{managed: {source: art/pond.tkrart, frame: ripple-01, region: bank}}",
    "{raster: {file: art/imported/odd-grid.png, rect: [0, 0, 4, 4]}}",
    "{source: art/pond.tkrart, frame: ripple-01, region: bank, file: art/imported/odd-grid.png}",
    "{file: art/imported/odd-grid.png, rect: [0, 0, 4, 4], region: bank}",
    "{source: art/pond.png, frame: ripple-01, region: bank}",
    "{source: art/pond.tkrart, frame: Ripple, region: bank}",
    "{frame: ripple-01, region: bank}",
  ]) {
    const result = readArtworkSource(SOURCE.replace("recipe: null", `recipe:\n      inputs:\n        - sample: ${sample}\n          offset: [0, 0]`));
    equal(result.ok, false);
  }
});

void test("source-free writes add the stamp and validate the document they serialize", () => {
  const model: ArtworkSource = {
    canvas: [4, 4],
    tags: ["pond", "rest"],
    metadata: { note: "ripple-01" },
    layers: [{ id: "ink", name: "Ink", visible: true, opacity: 255 }],
    regions: [{ id: "bank", name: "Bank" }],
    frames: [{
      id: "still", name: "Still", durationMs: 200,
      cels: [{ layer: "ink", png: PNG, offset: [0, 0] }],
      regions: [{ region: "bank", rect: [0, 0, 4, 4] }],
      recipe: null,
      overrides: [],
    }],
    retired: { layers: [], frames: [], regions: [] },
  };
  const written = writeArtworkSource(model);
  ok(written.ok);
  equal(written.text.startsWith('{\n  "contract": "artwork-source",\n  "version": "1.0.0-pre.1",'), true);
  const reread = readArtworkSource(written.text);
  ok(reread.ok);
  deepEqual(reread.artwork, { contract: "artwork-source", version: "1.0.0-pre.1", ...model });
  equal(writeArtworkSource({ ...model, frames: [] }).ok, false);
});

void test("stable IDs and authored references cannot be edited through the scalar command", () => {
  const idEdit = setArtworkSourceProperty(SOURCE, ["layers", 0, "id"], "renamed");
  equal(idEdit.ok, false);
  if (!idEdit.ok) ok(idEdit.problems[0]?.message.includes("IDs and references are preserved"));
});

void test("multiple YAML documents are refused rather than silently reading only the first", () => {
  const result = readArtworkSource(`${SOURCE}---\n${SOURCE}`);
  equal(result.ok, false);
  if (!result.ok) ok(result.problems.some((problem) => problem.message.includes("multiple documents")));
});
void test("managed artwork references require an authored frame-region rectangle and dependency graph is acyclic", () => {
  const selfReference = SOURCE.replace("recipe: null", `recipe:
      inputs:
        - sample: {source: art/self.tkrart, frame: still, region: bank}
          offset: [0, 0]`);
  const reports = checkDocuments([{ path: "art/self.tkrart", text: selfReference }]);
  ok(reports.some((report) => report.class === "native-art" && report.message.includes("cyclic artwork source dependency")));
  const noFrameRegion = selfReference.replace("    regions:\n      - {region: bank, rect: [0, 0, 4, 4]}\n", "    regions: []\n");
  const missing = checkDocuments([{ path: "art/self.tkrart", text: noFrameRegion }]);
  ok(missing.some((report) => report.class === "native-art" && report.message.includes("cannot resolve artwork source")));
});
void test("source byte and core-node caps reject before projecting YAML into the model", () => {
  const oversized = readArtworkSource(" ".repeat(4 * 1024 * 1024 + 1));
  equal(oversized.ok, false);
  if (!oversized.ok) ok(oversized.problems.some((problem) => problem.message.includes("4194304 UTF-8 bytes")));

  const manyTags = SOURCE.replace(
    "version: 1.0.0-pre.1\n",
    `version: 1.0.0-pre.1\ntags: [${Array.from({ length: 33_000 }, () => "tag").join(",")}]\n`,
  );
  const overNodes = readArtworkSource(manyTags);
  equal(overNodes.ok, false);
  if (!overNodes.ok) ok(overNodes.problems.some((problem) => problem.message.includes("32768 core nodes")));
});
