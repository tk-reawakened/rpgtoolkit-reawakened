import { deepEqual, equal, ok } from "node:assert/strict";
import test from "node:test";
import { artworkSourceReferences, checkDocuments, readArtworkSource, replaceArtworkCelWithEffect, setArtworkSourceProperty, writeArtworkSource, type ArtworkSource } from "../src/index.ts";

const PNG = `.tkr-artwork-pixels/${"1".repeat(64)}.png`;
const SOURCE = `# author comment\ncontract: artwork-source\nversion: 1.0.0-pre.1\ncanvas: [4, 4]\nlayers:\n  - {id: ink, name: Ink, visible: true, opacity: 255} # layer residue\nregions:\n  - {id: bank, name: Bank}\nframes:\n  - id: still\n    name: Still\n    durationMs: 200\n    cels:\n      - {layer: ink, png: ${PNG}, offset: [0, 0]}\n    regions:\n      - {region: bank, rect: [0, 0, 4, 4]}\n    recipe: null\n    overrides: []\nretired: {layers: [], frames: [], regions: []}\n`;

void test("artwork source reads a valid layered, framed document without losing its authored source", () => {
  const result = readArtworkSource(SOURCE);
  ok(result.ok);
  equal(result.artwork.layers[0]?.id, "ink");
  equal(result.artwork.frames[0]?.regions[0]?.region, "bank");
  equal(result.source, SOURCE);
  const written = writeArtworkSource(result.artwork, result.source);
  ok(written.ok);
  equal(written.text, SOURCE);
});

const EFFECT_PNG = `.tkr-artwork-pixels/${"2".repeat(64)}.png`;

void test("cel effects preserve CRLF block artwork and append the original only in the selected frame", () => {
  const lines = [
    "# artwork notes",
    "contract: artwork-source",
    "version: 1.0.0-pre.1",
    "metadata: {label: 'keep  spacing'}",
    "canvas: [4, 4]",
    "layers:",
    "  - # ink comment",
    "    id: ink",
    '    name: \'Ink "detail"\'',
    "    visible: true",
    "    opacity: 117 # ink opacity",
    "  - {id: fill, name: Fill, visible: true, opacity: 243} # fill note",
    "# regions note",
    "regions: [{id: corner, name: Corner}]",
    "frames:",
    "  - id: still",
    "    name: Still",
    "    durationMs: 200",
    "    cels:",
    "      - layer: ink",
    `        png: |2- # original path: ${PNG}`,
    `          ${PNG}`,
    "        offset: [-2, 3] # ink offset",
    `      - {layer: fill, png: ${PNG}, offset: [1, 2]} # fill cel`,
    "    regions: [{region: corner, rect: [0, 0, 4, 4]}]",
    "    recipe: {inputs: [{sample: {file: seed.png, rect: [0, 0, 1, 1]}, offset: [0, 0]}]}",
    `    overrides: [{png: ${PNG}, offset: [2, 2]}]`,
    "  - id: walk",
    "    name: Walk",
    "    durationMs: 100",
    `    cels: [{layer: ink, png: ${PNG}, offset: [3, -2]}]`,
    "    regions: []",
    "    recipe: null",
    "    overrides: []",
    "retired: {layers: [], frames: [], regions: []}",
    "pluginData:  # retain every byte",
    `  painter.test: {version: 1.0.0, data: {path: '${PNG}', mark: '  spaced  '}}   # tail`,
  ];
  const newline = "\r\n";
  const source = lines.join(newline);
  const before = readArtworkSource(source);
  ok(before.ok);
  deepEqual(before.pluginProblems, []);
  const result = replaceArtworkCelWithEffect(source, "still", "ink", EFFECT_PNG);
  ok(result.ok);
  const expected = source
    .replace(`${newline}          ${PNG}${newline}`, `${newline}          ${EFFECT_PNG}${newline}`)
    .replace(`${newline}# regions note`, `${newline}  - {id: ink-original, name: "Ink \\"detail\\" (original)", visible: false, opacity: 117}${newline}# regions note`)
    .replace(`${newline}    regions: [{region: corner`, `${newline}      - {layer: ink-original, png: ${PNG}, offset: [-2, 3]}${newline}    regions: [{region: corner`);
  equal(result.text, expected);

  const after = readArtworkSource(result.text);
  ok(after.ok);
  deepEqual(after.pluginProblems, []);
  deepEqual(after.artwork, {
    ...before.artwork,
    layers: [...before.artwork.layers, { id: "ink-original", name: 'Ink "detail" (original)', visible: false, opacity: 117 }],
    frames: [
      {
        ...before.artwork.frames[0],
        cels: [
          { layer: "ink", png: EFFECT_PNG, offset: [-2, 3] },
          before.artwork.frames[0]?.cels[1],
          { layer: "ink-original", png: PNG, offset: [-2, 3] },
        ],
      },
      before.artwork.frames[1],
    ],
  });
  const shown = setArtworkSourceProperty(result.text, ["layers", 2, "visible"], true);
  ok(shown.ok);
  equal(shown.text, expected.replace("visible: false", "visible: true"));
  equal(setArtworkSourceProperty(result.text, ["layers", 2, "visible"], "true").ok, false);
});

void test("cel effects preserve flow comments, quote style, trailing commas and opaque plugin text", () => {
  const source = `{
  contract: artwork-source, version: 1.0.0-pre.1,
  canvas: [4, 4],
  layers: [
    {id: ink, name: Ink, visible: false, opacity: 19}  # old layer
  ], # outer layer comment
  regions: [],
  frames: [{id: rest, name: Rest, durationMs: 13,
    cels: [{layer: ink, png: '${PNG}', offset: [4, -1]}, # cel note, includes a comma
    ],
    regions: [], recipe: null, overrides: []}],
  retired: {layers: [], frames: [], regions: []},
  pluginData: {painter.test: {version: 1.0.0, data: {other: '${PNG}', list: [  1,  2  ]}}},
} # root note`;
  const result = replaceArtworkCelWithEffect(source, "rest", "ink", EFFECT_PNG);
  ok(result.ok);
  equal(result.text, source
    .replace("opacity: 19}  # old layer\n", 'opacity: 19},  # old layer\n    {id: ink-original, name: "Ink (original)", visible: false, opacity: 19}\n')
    .replace(`png: '${PNG}'`, `png: '${EFFECT_PNG}'`)
    .replace("includes a comma\n", `includes a comma\n      {layer: ink-original, png: ${PNG}, offset: [4, -1]},\n`));
});

void test("cel backup is inserted before a dedented field after a standalone comment", () => {
  const source = SOURCE.replace(
    `- {layer: ink, png: ${PNG}, offset: [0, 0]}\n    regions:`,
    `- layer: ink\n        png: ${PNG}\n        offset: [0, 0]\n        # cel trailing note\n    regions:`,
  );
  ok(readArtworkSource(source).ok);
  const result = replaceArtworkCelWithEffect(source, "still", "ink", EFFECT_PNG);
  ok(result.ok);
  ok(result.text.includes(
    `        offset: [0, 0]\n      - {layer: ink-original, png: ${PNG}, offset: [0, 0]}\n        # cel trailing note\n    regions:`,
  ));
  const after = readArtworkSource(result.text);
  ok(after.ok);
  equal(after.artwork.frames[0]?.regions[0]?.region, "bank");
  equal(after.artwork.frames[0]?.cels[1]?.layer, "ink-original");
});

void test("cel backup insertion stays before regions after a nested block offset and comment", () => {
  const source = SOURCE.replace(
    `- {layer: ink, png: ${PNG}, offset: [0, 0]}\n    regions:`,
    `- layer: ink\n        png: ${PNG}\n        offset:\n          - 0\n          - 0\n          # nested offset note\n    regions:`,
  );
  ok(readArtworkSource(source).ok);
  const result = replaceArtworkCelWithEffect(source, "still", "ink", EFFECT_PNG);
  ok(result.ok);
  ok(result.text.includes(
    `          - 0\n      - {layer: ink-original, png: ${PNG}, offset: [0, 0]}\n          # nested offset note\n    regions:`,
  ));
  const after = readArtworkSource(result.text);
  ok(after.ok);
  equal(after.artwork.frames[0]?.regions[0]?.region, "bank");
  equal(after.artwork.frames[0]?.cels[1]?.layer, "ink-original");
});

void test("cel backup insertion starts before an explicit next-field key and intervening comment", () => {
  const source = SOURCE.replace(
    `    regions:\n      - {region: bank, rect: [0, 0, 4, 4]}`,
    `    ?\n      # frame regions\n      "regions"\n    : [{region: bank, rect: [0, 0, 4, 4]}]`,
  );
  ok(readArtworkSource(source).ok);
  const result = replaceArtworkCelWithEffect(source, "still", "ink", EFFECT_PNG);
  ok(result.ok);
  ok(result.text.includes(
    `      - {layer: ink-original, png: ${PNG}, offset: [0, 0]}\n    ?\n      # frame regions\n      "regions"\n    : [{region: bank, rect: [0, 0, 4, 4]}]`,
  ));
  const after = readArtworkSource(result.text);
  ok(after.ok);
  equal(after.artwork.frames[0]?.regions[0]?.region, "bank");
});

void test("cel effect refuses duplicate PNG mapping keys", () => {
  const duplicatePng = SOURCE.replace(
    `png: ${PNG}`,
    `png: ${PNG}, png: ${EFFECT_PNG}`,
  );
  const read = readArtworkSource(duplicatePng);
  equal(read.ok, false);
  if (!read.ok) ok(read.problems.some((problem) => problem.message.includes("duplicate key png")));
  equal(replaceArtworkCelWithEffect(duplicatePng, "still", "ink", EFFECT_PNG).ok, false);
});

void test("cel backup layer names escape non-printable YAML characters", () => {
  const source = SOURCE.replace("name: Ink", 'name: "Ink\\x7f"');
  const before = readArtworkSource(source);
  ok(before.ok);
  equal(before.artwork.layers[0]?.name, "Ink\x7f");
  const result = replaceArtworkCelWithEffect(source, "still", "ink", EFFECT_PNG);
  ok(result.ok);
  ok(result.text.includes('name: "Ink\\u007f (original)"'));
  const after = readArtworkSource(result.text);
  ok(after.ok);
  equal(after.artwork.layers[1]?.name, "Ink\x7f (original)");
});

void test("cel effect input rejects an anchored explicit YAML mapping key", () => {
  const anchoredKey = SOURCE.replace(
    `- {layer: ink, png: ${PNG}, offset: [0, 0]}`,
    `- layer: ink\n        ? &p png\n        : ${PNG}\n        offset: [0, 0]`,
  );
  const read = readArtworkSource(anchoredKey);
  equal(read.ok, false);
  if (!read.ok) ok(read.problems.some((problem) => problem.message.includes("anchors")));
  const result = replaceArtworkCelWithEffect(anchoredKey, "still", "ink", EFFECT_PNG);
  equal(result.ok, false);
});

void test("cel effects choose distinct original layer IDs within the length cap", () => {
  const layer = "x".repeat(64);
  const active = `${"x".repeat(55)}-original`;
  const retired = `${"x".repeat(53)}-original-2`;
  const original = `${"x".repeat(53)}-original-3`;
  const source = SOURCE.replace("id: ink", `id: ${layer}`)
    .replace("layer: ink", `layer: ${layer}`)
    .replace(" # layer residue", ` # layer residue\n  - {id: ${active}, name: Older, visible: false, opacity: 255}`)
    .replace("retired: {layers: []", `retired: {layers: [${retired}]`);
  const result = replaceArtworkCelWithEffect(source, "still", layer, EFFECT_PNG);
  ok(result.ok);
  const after = readArtworkSource(result.text);
  ok(after.ok);
  equal(original.length, 64);
  deepEqual(after.artwork.layers.map(({ id }) => id), [layer, active, original]);
  deepEqual(after.artwork.retired.layers, [retired]);
  equal(after.artwork.frames[0]?.cels[1]?.layer, original);
});

void test("cel effects refuse unchanged pixels, bad payloads, malformed documents and absent targets", () => {
  const absentCel = SOURCE.replace(`cels:\n      - {layer: ink, png: ${PNG}, offset: [0, 0]}`, "cels: []");
  const requests = [
    [SOURCE, "still", "ink", PNG, "unchanged"],
    [SOURCE, "still", "ink", `${EFFECT_PNG}\n`, "content-addressed"],
    [SOURCE, "missing", "ink", EFFECT_PNG, "frame"],
    [SOURCE, "still", "missing", EFFECT_PNG, "layer"],
    [absentCel, "still", "ink", EFFECT_PNG, "no cel"],
    [SOURCE.replace("layer: ink", "layer: absent"), "still", "ink", EFFECT_PNG, "missing layer"],
    [`${SOURCE}broken: [`, "still", "ink", EFFECT_PNG, "Flow sequence"],
  ] as const;
  for (const [source, frame, layer, png, message] of requests) {
    const refused = replaceArtworkCelWithEffect(source, frame, layer, png);
    equal(refused.ok, false, message);
    if (!refused.ok) ok(refused.problems.some((problem) => problem.message.includes(message)), message);
  }
});

void test("cel effects refuse a new document that would exceed the layer limit", () => {
  const fillers = Array.from({ length: 127 }, (_, i) => `  - {id: fill-${i}, name: Fill, visible: true, opacity: 255}\n`).join("");
  const source = SOURCE.replace("regions:\n  -", `${fillers}regions:\n  -`);
  equal(readArtworkSource(source).ok, true);
  const result = replaceArtworkCelWithEffect(source, "still", "ink", EFFECT_PNG);
  equal(result.ok, false);
  if (!result.ok) deepEqual(result.problems.map(({ path, message }) => [path, message]), [["layers", "at most 128 layers are allowed"]]);
});

void test("property edits splice one scalar and retain comments, ordering and authored style", () => {
  const result = setArtworkSourceProperty(SOURCE, ["layers", 0, "opacity"], 127);
  ok(result.ok);
  equal(result.text.includes("# author comment"), true);
  equal(result.text.includes("# layer residue"), true);
  equal(result.text.includes("opacity: 127"), true);
  equal(result.text.replace("opacity: 127", "opacity: 255"), SOURCE);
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
