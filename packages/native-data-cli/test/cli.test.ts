import { deepEqual, equal, ok } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { runCli } from "../src/index.ts";
import { matchProjectEntry, type FolderEntry } from "../src/run.ts";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string): string => join(here, "fixtures", name);
const FIELDS: string[] = [];
/** Placeholder extensions are read through the `--ext` override; the registry holds `.tkranm`. */
const PLACEHOLDER = ["--ext", ".yaml"];

/** Run the checker over a fixture folder; the JSON result is the contract, the text is its rendering. */
function check(
  name: string,
  args: readonly string[] = FIELDS,
): { readonly exitCode: number; readonly text: string; readonly reports: unknown[]; readonly documents: number } {
  const text = runCli([...args, fixture(name)]);
  const json = runCli([...args, "--json", fixture(name)]);
  equal(text.exitCode, json.exitCode);
  const parsed = JSON.parse(json.stdout) as { schema: string; documents: number; problems: number; reports: unknown[] };
  equal(parsed.schema, "tkr-native-check/1");
  equal(parsed.problems, parsed.reports.length);
  return { exitCode: text.exitCode, text: text.stdout, reports: parsed.reports, documents: parsed.documents };
}

/** A fingerprint of everything observable about a folder: names, bytes, modes and times. */
function fingerprint(root: string): string {
  const hash = createHash("sha256");
  const visit = (folder: string, prefix: string): void => {
    for (const name of readdirSync(folder).sort()) {
      const path = join(folder, name);
      const stat = statSync(path);
      hash.update(`${prefix}${name}\0${stat.isDirectory() ? "d" : "f"}\0${stat.mode}\0${stat.mtimeMs}\0${stat.size}\0`);
      if (stat.isDirectory()) visit(path, `${prefix}${name}/`);
      else hash.update(readFileSync(path));
    }
  };
  visit(root, "");
  return hash.digest("hex");
}

void test("the clean folder reports nothing", () => {
  const result = check("clean", PLACEHOLDER);
  deepEqual([result.exitCode, result.documents, result.reports], [0, 2, []]);
  equal(result.text, "2 documents checked, 0 problems found\n");
});

void test("by default a native document is a file with a registered extension, matched without regard to A-Z case", () => {
  const result = check("native-clean");
  deepEqual([result.exitCode, result.documents, result.reports], [0, 2, []]);
  equal(result.text, "2 documents checked, 0 problems found\n");
});

void test("missing or malformed stamps are reported with the path, the key and the text found", () => {
  const result = check("stamp", PLACEHOLDER);
  equal(result.exitCode, 1);
  equal(
    result.text,
    [
      "missing-version.yaml: stamp key `version` is missing",
      'not-first.yaml:3: stamp key `version` is not among the first two keys: `version` is key 3, but `contract` and `version` must be the first two keys; found "name", "contract" first',
      'number-version.yaml:2: stamp key `version` is malformed: patch is missing (YAML reads it as a number, not as text); found "1.0"',
      'prefixed-version.yaml:2: stamp key `version` is malformed: a prefix is not part of the version; found "v1.2.3"',
      'repeated-contract.yaml:3: stamp key `contract` is repeated: `contract` appears 2 times; it must appear once; found "animation-clip", "actor"',
      "unreadable.yaml:2: stamp cannot be read: YAML error: Flow sequence in block collection must be sufficiently indented and end with a ] at line 2, column 1",
      "7 documents checked, 6 problems found",
      "",
    ].join("\n"),
  );
  const stamp = (path: string, key: string | null, problem: string, found: string[], reason: string, line: number | null) => ({ class: "stamp", path, key, problem, found, reason, line });
  deepEqual(result.reports, [
    stamp("missing-version.yaml", "version", "missing", [], "the document has no `version` key", null),
    stamp("not-first.yaml", "version", "not-first", ["name", "contract"], "`version` is key 3, but `contract` and `version` must be the first two keys", 3),
    stamp("number-version.yaml", "version", "malformed", ["1.0"], "patch is missing (YAML reads it as a number, not as text)", 2),
    stamp("prefixed-version.yaml", "version", "malformed", ["v1.2.3"], "a prefix is not part of the version", 2),
    stamp("repeated-contract.yaml", "contract", "repeated", ["animation-clip", "actor"], "`contract` appears 2 times; it must appear once", 3),
    stamp("unreadable.yaml", null, "unreadable", [], "YAML error: Flow sequence in block collection must be sufficiently indented and end with a ] at line 2, column 1", 2),
  ]);
});

void test("a clip and an actor with one name are two IDs because the ID includes the extension", () => {
  const result = check("same-stem", [...FIELDS, "--ext", ".tkranm", "--ext", ".tkract"]);
  deepEqual([result.exitCode, result.documents, result.reports], [0, 2, []]);
});

void test("an extension that names a different contract than the stamp is reported with the path, the extension and both contracts", () => {
  const result = check("extension-mismatch");
  equal(result.exitCode, 1);
  deepEqual(result.reports, [
    { class: "extension-contract-mismatch", path: "clips/walk.tkranm", extension: ".tkranm", registered: "animation-clip", stamp: "actor" },
  ]);
  equal(
    result.text,
    "clips/walk.tkranm: the extension `.tkranm` is registered for the contract `animation-clip`, but the stamp names `actor`. Either the extension or the stamp is wrong; the checker cannot tell which.\n1 document checked, 1 problem found\n",
  );
});


void test("the checker writes nothing: every fixture folder is byte, mode and time identical after a run", () => {
  const before = fingerprint(join(here, "fixtures"));
  for (const name of readdirSync(join(here, "fixtures"))) {
    for (const args of [FIELDS, PLACEHOLDER]) {
      runCli([...args, fixture(name)]);
      runCli([...args, "--json", fixture(name)]);
    }
  }
  equal(fingerprint(join(here, "fixtures")), before);
});

void test("a file that is not UTF-8 is named as unreadable instead of being guessed at", () => {
  const folder = mkdtempSync(join(tmpdir(), "tkr-native-check-"));
  try {
    writeFileSync(join(folder, "bad.tkranm"), Buffer.from([0x63, 0x6f, 0xff, 0xfe]));
    writeFileSync(join(folder, "notes.txt"), "not a document");
    const result = JSON.parse(runCli([...FIELDS, "--json", folder]).stdout) as { documents: number; reports: unknown[] };
    equal(result.documents, 1);
    deepEqual(result.reports, [
      { class: "stamp", path: "bad.tkranm", key: null, problem: "unreadable", found: [], reason: "the file is not valid UTF-8 text", line: null },
    ]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

void test("a legacy file beside a native document is skipped unread: only the native document is reported on", () => {
  const folder = mkdtempSync(join(tmpdir(), "tkr-native-check-"));
  try {
    // Legacy binary: not UTF-8, not YAML. If the walk opened it, it would be reported as unreadable.
    writeFileSync(join(folder, "walk.anm"), Buffer.from([0x52, 0x50, 0x47, 0x54, 0xff, 0xfe, 0x00, 0x03]));
    writeFileSync(join(folder, "hero.brd"), Buffer.from([0xff, 0x00, 0x80]));
    // Not registered, so not a native document either: skipped, and not reported.
    writeFileSync(join(folder, "walk.tkrxyz"), "contract: [broken\n");
    writeFileSync(join(folder, "notes.yaml"), "contract: [broken\n");
    writeFileSync(join(folder, "walk.tkranm"), "contract: animation-clip\n");
    const result = JSON.parse(runCli([...FIELDS, "--json", folder]).stdout) as { documents: number; reports: unknown[] };
    equal(result.documents, 1);
    deepEqual(result.reports, [
      {
        class: "stamp",
        path: "walk.tkranm",
        key: "version",
        problem: "missing",
        found: [],
        reason: "the document has no `version` key",
        line: null,
      },
    ]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

void test("retired link flags are rejected explicitly and an unreadable folder is an exit code, not a crash", () => {
  const help = runCli(["--help"]);
  equal(help.exitCode, 0);
  ok(help.stdout.includes("only reports and never changes a file"));
  equal(runCli(["--owner-field", "owner", fixture("clean")]).exitCode, 2);
  equal(runCli(["--plugins-field", "plugins", fixture("clean")]).exitCode, 2);
  equal(runCli([...FIELDS, "--bogus", fixture("clean")]).exitCode, 2);
  equal(runCli([...FIELDS]).exitCode, 2);
  equal(runCli([...FIELDS, join(here, "fixtures", "does-not-exist")]).exitCode, 3);
});

void test("the command-line entry point exits 0 on a clean folder and 1 on a broken one", () => {
  const run = (name: string) => spawnSync(process.execPath, [join(here, "..", "src", "cli.ts"), ...FIELDS, fixture(name)], { encoding: "utf8" });
  const clean = run("native-clean");
  deepEqual([clean.status, clean.stdout, clean.stderr], [0, "2 documents checked, 0 problems found\n", ""]);
  const broken = run("extension-mismatch");
  equal(broken.status, 1);
  ok(broken.stdout.startsWith("clips/walk.tkranm: the extension `.tkranm` is registered for the contract `animation-clip`"));
});

/** An uncompressed 24-bit bitmap of `width` by `height`, all black: the smallest image the core decoder reads. */
function bmp(width: number, height: number): Buffer {
  const stride = Math.ceil((width * 3) / 4) * 4;
  const bytes = Buffer.alloc(54 + stride * height);
  bytes.write("BM", 0, "latin1");
  bytes.writeUInt32LE(bytes.length, 2);
  bytes.writeUInt32LE(54, 10);
  bytes.writeUInt32LE(40, 14);
  bytes.writeInt32LE(width, 18);
  bytes.writeInt32LE(height, 22);
  bytes.writeUInt16LE(1, 26);
  bytes.writeUInt16LE(24, 28);
  bytes.writeUInt32LE(stride * height, 34);
  return bytes;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, "ascii");
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + data.length)), 8 + data.length);
  return chunk;
}

function crc32(bytes: Buffer): number {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) value = (value & 1) === 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  }
  return (value ^ 0xffffffff) >>> 0;
}

function canonicalRgbaPng(): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(Buffer.from([0, 255, 0, 0, 255]))),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

const ART_TILE = `contract: tile
version: 1.0.0-pre.1
name: Tile
projection: 2d
role: floor
visual:
  transparent: {mode: alpha}
  sample: {file: Bitmap/sheet.bmp, rect: [0, 0, 32, 32]}
`;

const ART_TILESET = `contract: tileset
version: 1.0.0-pre.2
name: Village
expects: {projection: 2d, cellSize: [32, 32]}
tiles:
  - {tile: Tiles/grass.tkrtle}
  - {tile: Tiles/wall.tkrtle}
sources:
  - id: sheet
    file: Bitmap/sheet.bmp
    grid: {width: 32, height: 32, marginX: 0, marginY: 0, gapX: 0, gapY: 0}
    transparent: {mode: alpha}
isoBlocks:
  - id: stone
    name: Stone
    heightPixels: 32
    faces:
      top: {source: sheet, cell: [0, 0]}
      left: {source: sheet, cell: [1, 0]}
      right: {source: sheet, cell: [0, 0]}
    collision: solid
outputBinding:
  target: Tiles/village.tst
  detail: 1
  slots:
    - {slot: 1, tile: Tiles/grass.tkrtle}
    - {slot: 2, tile: Tiles/wall.tkrtle}
`;

type ArtRunReport = { readonly class: string; readonly path: string; readonly field: string; readonly message: string };

/** Run the checker over a temporary project holding the tileset above and, when given, its source image at `imagePath`. */
function checkArtProject(image: Buffer | null, imagePath = "Bitmap/sheet.bmp"): { readonly exitCode: number; readonly reports: ArtRunReport[] } {
  const folder = mkdtempSync(join(tmpdir(), "tkr-native-check-"));
  try {
    writeFileSync(join(folder, "village.tkrtst"), ART_TILESET);
    mkdirSync(join(folder, "Tiles"), { recursive: true });
    writeFileSync(join(folder, "Tiles/grass.tkrtle"), ART_TILE);
    writeFileSync(join(folder, "Tiles/wall.tkrtle"), ART_TILE);
    if (image !== null) {
      mkdirSync(join(folder, dirname(imagePath)), { recursive: true });
      writeFileSync(join(folder, imagePath), image);
    }
    const result = runCli(["--json", folder]);
    const parsed = JSON.parse(result.stdout) as { reports: ArtRunReport[] };
    return { exitCode: result.exitCode, reports: parsed.reports };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

void test("a tileset whose source image exists and holds every cell is clean", () => {
  const { exitCode, reports } = checkArtProject(bmp(64, 32));
  deepEqual([exitCode, reports], [0, []]);
});

void test("a tileset whose source image is missing or not a readable image fails", () => {
  for (const image of [null, Buffer.from("not an image")]) {
    const { exitCode, reports } = checkArtProject(image);
    equal(exitCode, 1);
    ok(reports.some((report) => report.class === "native-art" && report.path === "village.tkrtst" && report.field === "sources[0].file"));
  }
});

void test("a tileset cell outside its source image fails", () => {
  const { exitCode, reports } = checkArtProject(bmp(32, 32));
  equal(exitCode, 1);
  ok(reports.length > 0 && reports.every((report) => report.class === "native-art" && report.path === "village.tkrtst"));
});

void test("a source image is found whatever the casing of its authored path, as project paths compare", () => {
  const { exitCode, reports } = checkArtProject(bmp(64, 32), "bitmap/SHEET.BMP");
  deepEqual([exitCode, reports], [0, []]);
});

void test("a source path that climbs out of the project is not satisfied by a real image beside it", () => {
  const parent = mkdtempSync(join(tmpdir(), "tkr-native-check-"));
  try {
    const project = join(parent, "project");
    mkdirSync(project);
    mkdirSync(join(parent, "outside"));
    writeFileSync(join(parent, "outside", "sheet.bmp"), bmp(64, 32));
    writeFileSync(join(project, "village.tkrtst"), ART_TILESET.replace("Bitmap/sheet.bmp", "../outside/sheet.bmp"));
    const result = runCli(["--json", project]);
    const parsed = JSON.parse(result.stdout) as { reports: ArtRunReport[] };
    equal(result.exitCode, 1);
    ok(parsed.reports.some((report) => report.class === "native-art" && report.field === "sources[0].file"));
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

void test("artwork payload references require canonical PNG bytes and the path's exact SHA-256", () => {
  const folder = mkdtempSync(join(tmpdir(), "tkr-native-check-"));
  try {
    const bmpBytes = bmp(1, 1);
    const bmpHash = createHash("sha256").update(bmpBytes).digest("hex");
    const pngBytes = readFileSync(join(here, "../../../media/tkr.png"));
    const actualPngHash = createHash("sha256").update(pngBytes).digest("hex");
    const wrongHash = "0".repeat(64) === actualPngHash ? "1".repeat(64) : "0".repeat(64);
    const bmpPath = `.tkr-artwork-pixels/${bmpHash}.png`;
    const wrongHashPath = `.tkr-artwork-pixels/${wrongHash}.png`;
    const noncanonicalPath = `.tkr-artwork-pixels/${actualPngHash}.png`;
    mkdirSync(join(folder, ".tkr-artwork-pixels"));
    writeFileSync(join(folder, bmpPath), bmpBytes);
    writeFileSync(join(folder, wrongHashPath), pngBytes);
    writeFileSync(join(folder, noncanonicalPath), pngBytes);
    writeFileSync(join(folder, "icon.tkrart"), `contract: artwork-source
version: 1.0.0-pre.1
canvas: [1, 1]
layers: [{id: ink, name: Ink, visible: true, opacity: 255}]
regions: [{id: pixel, name: Pixel}]
frames:
  - id: still
    name: Still
    durationMs: 100
    cels: [{layer: ink, png: ${bmpPath}, offset: [0, 0]}]
    regions: [{region: pixel, rect: [0, 0, 1, 1]}]
    recipe: null
    overrides: [{png: ${wrongHashPath}, offset: [0, 0]}, {png: ${noncanonicalPath}, offset: [0, 0]}]
retired: {layers: [], frames: [], regions: []}
`);
    const parsed = JSON.parse(runCli(["--json", folder]).stdout) as { reports: ArtRunReport[] };
    ok(parsed.reports.some((report) => report.class === "native-art" && report.field === "frames[0].cels[0].png"));
    ok(parsed.reports.some((report) => report.class === "native-art" && report.field === "frames[0].overrides[0].png"));
    ok(parsed.reports.some((report) => report.class === "native-art" && report.field === "frames[0].overrides[1].png" && report.message.includes("non-canonical PNG chunk sRGB")));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

void test("canonical managed PNG payloads are accepted and encoded payload limits are preflighted", () => {
  const folder = mkdtempSync(join(tmpdir(), "tkr-native-check-"));
  try {
    const bytes = canonicalRgbaPng();
    const digest = createHash("sha256").update(bytes).digest("hex");
    const path = `.tkr-artwork-pixels/${digest}.png`;
    mkdirSync(join(folder, ".tkr-artwork-pixels"));
    writeFileSync(join(folder, path), bytes);
    writeFileSync(join(folder, "icon.tkrart"), `contract: artwork-source
version: 1.0.0-pre.1
canvas: [1, 1]
layers: [{id: ink, name: Ink, visible: true, opacity: 255}]
regions: [{id: pixel, name: Pixel}]
frames:
  - id: still
    name: Still
    durationMs: 100
    cels: [{layer: ink, png: ${path}, offset: [0, 0]}]
    regions: [{region: pixel, rect: [0, 0, 1, 1]}]
    recipe: null
    overrides: []
retired: {layers: [], frames: [], regions: []}
`);
    const accepted = runCli(["--json", folder]);
    const clean = JSON.parse(accepted.stdout) as { reports: ArtRunReport[] };
    deepEqual([accepted.exitCode, clean.reports], [0, []]);

    writeFileSync(join(folder, path), Buffer.alloc(0));
    truncateSync(join(folder, path), 128 * 1024 * 1024 + 1);
    const oversized = runCli(["--json", folder]);
    const rejected = JSON.parse(oversized.stdout) as { reports: ArtRunReport[] };
    ok(rejected.reports.some((report) => report.class === "native-art"
      && report.field === "frames[0].cels[0].png" && report.message.includes("exceeds 128 MiB")));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

void test("two project names that fold alike are ambiguous, never an exact-case or first-position choice", () => {
  const entries: FolderEntry[] = [
    { name: "Sheet.bmp", directory: false },
    { name: "sheet.BMP", directory: false },
  ];
  deepEqual(matchProjectEntry(entries, "sheet.bmp", false), { ambiguous: ["Sheet.bmp", "sheet.BMP"] });
  deepEqual(matchProjectEntry([{ name: "sheet.bmp", directory: false }], "SHEET.BMP", false), { entry: { name: "sheet.bmp", directory: false } });
  deepEqual(matchProjectEntry([{ name: "Bitmap", directory: true }], "bitmap", false), null);
  deepEqual(matchProjectEntry([{ name: "Bitmap", directory: true }, { name: "bitmap.bmp", directory: false }], "BITMAP", true), { entry: { name: "Bitmap", directory: true } });
});

void test("a canonical-shape managed PNG with a bad chunk CRC is refused at the consumer boundary", () => {
  const folder = mkdtempSync(join(tmpdir(), "tkr-native-check-"));
  try {
    const bytes = Buffer.from(canonicalRgbaPng());
    const idatLength = bytes.readUInt32BE(33);
    bytes[33 + 8 + idatLength] = bytes[33 + 8 + idatLength]! ^ 0xff;
    const digest = createHash("sha256").update(bytes).digest("hex");
    const path = `.tkr-artwork-pixels/${digest}.png`;
    mkdirSync(join(folder, ".tkr-artwork-pixels"));
    writeFileSync(join(folder, path), bytes);
    writeFileSync(join(folder, "icon.tkrart"), `contract: artwork-source
version: 1.0.0-pre.1
canvas: [1, 1]
layers: [{id: ink, name: Ink, visible: true, opacity: 255}]
regions: [{id: pixel, name: Pixel}]
frames:
  - id: still
    name: Still
    durationMs: 100
    cels: [{layer: ink, png: ${path}, offset: [0, 0]}]
    regions: [{region: pixel, rect: [0, 0, 1, 1]}]
    recipe: null
    overrides: []
retired: {layers: [], frames: [], regions: []}
`);
    const result = runCli(["--json", folder]);
    const parsed = JSON.parse(result.stdout) as { reports: ArtRunReport[] };
    equal(result.exitCode, 1);
    ok(parsed.reports.some((report) => report.class === "native-art"
      && report.field === "frames[0].cels[0].png" && report.message.includes("CRC mismatch")));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

void test("an over-limit payload closure is refused from file sizes before any payload is read whole", () => {
  const folder = mkdtempSync(join(tmpdir(), "tkr-native-check-"));
  try {
    const paths = Array.from({ length: 5 }, (_, index) => `.tkr-artwork-pixels/${String(index + 1).repeat(64)}.png`);
    mkdirSync(join(folder, ".tkr-artwork-pixels"));
    for (const path of paths) {
      writeFileSync(join(folder, path), canonicalRgbaPng());
      truncateSync(join(folder, path), 103 * 1024 * 1024);
    }
    const frames = paths.map((path, index) => `  - id: frame-${index + 1}
    name: Frame ${index + 1}
    durationMs: 100
    cels: [{layer: ink, png: ${path}, offset: [0, 0]}]
    regions: [{region: pixel, rect: [0, 0, 1, 1]}]
    recipe: null
    overrides: []`).join("\n");
    writeFileSync(join(folder, "icon.tkrart"), `contract: artwork-source
version: 1.0.0-pre.1
canvas: [1, 1]
layers: [{id: ink, name: Ink, visible: true, opacity: 255}]
regions: [{id: pixel, name: Pixel}]
frames:
${frames}
retired: {layers: [], frames: [], regions: []}
`);
    const result = runCli(["--json", folder]);
    const parsed = JSON.parse(result.stdout) as { reports: ArtRunReport[] };
    equal(result.exitCode, 1);
    deepEqual(parsed.reports.map((report) => [report.class, report.field]), [["native-art", "frames"]]);
    equal(parsed.reports[0]!.message.includes("exceeds 512 MiB"), true);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
void test("late JPEG headers reveal aggregate raster limits before any raster decode", () => {
  const folder = mkdtempSync(join(tmpdir(), "tkr-native-check-"));
  try {
    const app = Buffer.alloc(65_537);
    app[0] = 0xff;
    app[1] = 0xe0;
    app.writeUInt16BE(65_535, 2);
    const sof = Buffer.alloc(19);
    sof.set([0xff, 0xc0], 0);
    sof.writeUInt16BE(17, 2);
    sof[4] = 8;
    sof.writeUInt16BE(2049, 5);
    sof.writeUInt16BE(4096, 7);
    sof[9] = 3;
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), app, app, sof]);
    writeFileSync(join(folder, "a.jpg"), jpeg);
    writeFileSync(join(folder, "b.jpg"), jpeg);
    writeFileSync(join(folder, "art.tkrart"), `contract: artwork-source
version: 1.0.0-pre.1
canvas: [1, 1]
layers: []
regions: []
frames:
  - id: still
    name: Still
    durationMs: 100
    cels: []
    regions: []
    recipe:
      inputs:
        - sample: {file: a.jpg, rect: [0, 0, 4096, 2049]}
          offset: [0, 0]
        - sample: {file: b.jpg, rect: [0, 0, 4096, 2049]}
          offset: [0, 0]
    overrides: []
retired: {layers: [], frames: [], regions: []}
`);
    const result = runCli(["--json", folder]);
    const parsed = JSON.parse(result.stdout) as { reports: ArtRunReport[] };
    equal(result.exitCode, 1);
    deepEqual(parsed.reports.map((report) => [report.path, report.field, report.message]), [
      ["art.tkrart", "frames", "sum of unique decoded raster inputs in the managed dependency closure exceeds 16,777,216 pixels"],
    ]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
