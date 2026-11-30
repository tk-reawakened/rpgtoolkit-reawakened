import { deepEqual, equal, ok } from "node:assert/strict";
import test from "node:test";
import { artworkSourceReferences, checkDocuments, readArtworkSource, setArtworkSourceProperty, writeArtworkSource, type ArtworkSource } from "../src/index.ts";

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

void test("property edits splice one scalar and retain comments, ordering and authored style", () => {
  const result = setArtworkSourceProperty(SOURCE, ["layers", 0, "opacity"], 127);
  ok(result.ok);
  equal(result.text.includes("# author comment"), true);
  equal(result.text.includes("# layer residue"), true);
  equal(result.text.includes("opacity: 127"), true);
  equal(result.text.replace("opacity: 127", "opacity: 255"), SOURCE);
});

void test("invalid bounds, duplicate IDs, unsupported YAML aliases and malformed payload paths are refused", () => {
  for (const text of [
    SOURCE.replace("canvas: [4, 4]", "canvas: [8192, 8192]"),
    SOURCE.replace("id: bank, name: Bank", "id: ink, name: Bank"),
    SOURCE.replace("regions:\n  -", "regions: &r\n  -"),
    SOURCE.replace(PNG, "../pixels.png"),
  ]) equal(readArtworkSource(text).ok, false);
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
