import { createHash } from "node:crypto";
import { deepEqual, equal, match, ok } from "node:assert/strict";
import { test } from "node:test";
import { exampleBoard } from "./fixtures.ts";
import { createCheckpointGroups, createDocumentWorkspace, createSceneBuildOwnership, createSceneBuildOwnershipStorage, encodeScenePng, prepareGamePackage, prepareGameSetup, prepareTerrainSceneProject, writePreparedTerrainSceneProject } from "../src/index.ts";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { platformOk } from "@tk-reawakened/platform-services";
import { PACKAGE_LIMITS, loadPackage, newProjectMainFile, readDistributionManifest, readZip, utf8Decode, utf8Encode, writeMainFile } from "@tk-reawakened/core";

function authoredMain(startupPrg = "start.prg", initBoard = "start.brd", initChar = "", gameTitle = "A Test Game"): Uint8Array {
  const result = writeMainFile({ ...newProjectMainFile(), gameTitle, startupPrg, initBoard, initChar });
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

function packageHost(files: Readonly<Record<string, Uint8Array>> = {}) {
  const host = createMemoryPlatformServices({ files });
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: host });
  const packageExport = {
    async sha256(bytes: Uint8Array) {
      return platformOk(createHash("sha256").update(bytes).digest("hex"));
    },
    async downloadFile() {
      return platformOk(undefined);
    },
  };
  return { host, workspace, services: { fs: host.fs, dialogs: host.dialogs, packageExport } };
}

function authoredFiles(startupPrg = "start.prg", initBoard = "start.brd", scriptSpecPath = "Prg/script-spec/startup.prg"): Readonly<Record<string, Uint8Array>> {
  return {
    "Main/demo.gam": authoredMain(startupPrg, initBoard),
    "Prg/start.prg": utf8Encode("END\n"),
    "Boards/start.brd": exampleBoard(4),
    "Main/other.gam": utf8Encode("not the selected game"),
    "Saved/save.sav": utf8Encode("save"),
    "Prg/smoke.spec.prg": utf8Encode("test only"),
    "Prg/visual-fixtures.spec.prg": utf8Encode("TOOL-12 saved fixture source"),
    [scriptSpecPath]: utf8Encode("test-only library"),
    "Notes/editor.tkrscn": utf8Encode("editor scene outside the game's Boards folder"),
    "Tiles/editor.tkrTst": utf8Encode("editor tiles"),
    "Packs/editor.tkrpack": utf8Encode("editor package"),
    "project.TKRPROJ": utf8Encode("contract: project\nversion: 1.0.0-pre.1\n"),
    ".tkr-history/snapshot.bin": utf8Encode("history"),
    ".TKR-Tests/Boards/wall.brd": utf8Encode("fixture board"),
    ".TKR-Tests/Prg/helper.prg": utf8Encode("fixture helper"),
    ".TKR-Tests/Prg/visual-fixtures.spec.prg": utf8Encode("TOOL-12 source in the reserved test overlay"),
  };
}

test("preflight creates a readable playable TPK and exact sibling install descriptor with auditable exclusions", async () => {
  const { workspace, services } = packageHost({
    ...authoredFiles("start.prg", "start.brd", "Prg/Script-Spec/startup.prg"),
    "Prg/script-spec-extra/startup.prg": utf8Encode("ordinary sibling program"),
    "Media/Prg/script-spec/startup.prg": utf8Encode("ordinary media asset"),
    ".tkr/launch.json": utf8Encode("{}"),
    ".tkr/editor-settings.json": utf8Encode("{}"),
  });
  const groups = createCheckpointGroups({ fs: services.fs, projectId: "memory-project", hash: async (bytes) => createHash("sha256").update(bytes).digest("hex"), newId: () => "export-proof", time: () => "2026-11-15", guard: async () => null, consent: async () => true });
  const checkpoint = await groups.commit([{ path: "Prg/start.prg", bytes: utf8Encode("END\n") }]); ok(checkpoint.ok);
  const outcome = await prepareGamePackage({ projectId: "memory-project", signal: new AbortController().signal, checkInputState: null, workspace, services, mainPath: "Main/demo.gam", version: "1.2.3" });
  ok(outcome.ok, outcome.ok ? "" : outcome.message);
  const prepared = outcome.value;
  ok(prepared.excludedFiles.some((path) => path.startsWith(".tkr-history/groups/")));
  ok(prepared.excludedFiles.some((path) => path.startsWith(".tkr-history/contents/")));
  ok(prepared.excludedFiles.some((path) => path.startsWith(".tkr-history/progress/")));

  deepEqual([...prepared.includedFiles].sort(), ["Boards/start.brd", "Main/demo.gam", "Media/Prg/script-spec/startup.prg", "Prg/script-spec-extra/startup.prg", "Prg/start.prg"]);
  for (const path of ["Main/other.gam", "Saved/save.sav", "Prg/smoke.spec.prg", "Prg/visual-fixtures.spec.prg", "Prg/Script-Spec/startup.prg", "Notes/editor.tkrscn", "Tiles/editor.tkrTst", "Packs/editor.tkrpack", "project.TKRPROJ", ".tkr/launch.json", ".tkr/editor-settings.json", ".TKR-Tests/Boards/wall.brd", ".TKR-Tests/Prg/helper.prg", ".TKR-Tests/Prg/visual-fixtures.spec.prg"]) {
    ok(prepared.excludedFiles.includes(path), `${path} should be reported as excluded`);
  }

  ok(!prepared.includedFiles.some((path) => path.startsWith(".tkr-history")), "history is never an included file");
  const loaded = loadPackage({ kind: "tpk", name: prepared.package.fileName, bytes: prepared.package.bytes });
  ok(loaded.ok, loaded.ok ? "" : loaded.error.message);
  const manifest = readDistributionManifest(loaded.value);
  ok(manifest.ok, manifest.ok ? "" : manifest.error.message);
  equal(manifest.value.main, "Main/demo.gam");
  ok(!loaded.value.files.some((file) => file.path.startsWith(".tkr-history")), "the produced archive holds no history record");
  deepEqual(new Set(manifest.value.index), new Set(prepared.includedFiles));
  const shipped = loaded.value.files.map((file) => file.path.toLowerCase());
  deepEqual(shipped.filter((path) => path.includes(".tkr-tests") || path.endsWith(".spec.prg")), [], "the produced package holds no creator-test file");
  deepEqual(shipped.filter((path) => path.startsWith("prg/script-spec/")), [], "the produced package holds no root-relative script-spec helper");
  ok(shipped.includes("media/prg/script-spec/startup.prg"), "a similarly named folder outside Prg remains an asset");

  const descriptor = JSON.parse(utf8Decode(prepared.descriptor.bytes)) as Record<string, unknown>;
  deepEqual(Object.keys(descriptor), ["schema", "file", "sha256", "size", "gameId", "title", "version"]);
  equal(descriptor["schema"], 1);
  equal(descriptor["file"], prepared.package.fileName);
  equal(descriptor["sha256"], createHash("sha256").update(prepared.package.bytes).digest("hex"));
  equal(descriptor["size"], prepared.package.bytes.byteLength);
  equal(descriptor["title"], "A Test Game");
  equal(descriptor["version"], "1.2.3");
  workspace.dispose();
});

test("packaging refuses unsaved documents instead of saving them for the author", async () => {
  const { host, workspace, services } = packageHost(authoredFiles());
  const opened = await workspace.open("Main/demo.gam");
  ok(opened.ok);
  if (!opened.ok) return;
  ok(opened.document.apply({ type: "set-game-title", title: "Unsaved title" }).ok);
  equal(opened.document.getSnapshot().dirty, true, "the edit is unsaved");
  const before = host.bytesOf("Main/demo.gam");
  const outcome = await prepareGamePackage({ projectId: "memory-project", signal: new AbortController().signal, checkInputState: null, workspace, services, mainPath: "Main/demo.gam", version: "1.0" });
  equal(outcome.ok, false);
  if (!outcome.ok) {
    match(outcome.message, /Save these open documents before packaging: Main\/demo\.gam/);
    match(outcome.message, /does not save them for you/);
  }
  equal(opened.document.getSnapshot().dirty, true, "packaging never saved the document");
  deepEqual(host.bytesOf("Main/demo.gam"), before, "the file on disk is unchanged");
  workspace.dispose();
});

test("packaging refuses a view's buffered accepted edits even when the snapshot is clean", async () => {
  const { host, workspace, services } = packageHost(authoredFiles());
  const opened = await workspace.open("Main/demo.gam");
  ok(opened.ok);
  if (!opened.ok) return;
  const unregister = workspace.pendingEdits(opened.document).register({ busy: () => true, idle: async () => {}, holdsDraft: () => false });
  try {
    equal(opened.document.getSnapshot().dirty, false, "the model has not received the view's edits yet");
    const before = host.bytesOf("Main/demo.gam");
    const outcome = await prepareGamePackage({ projectId: "memory-project", signal: new AbortController().signal, checkInputState: null, workspace, services, mainPath: "Main/demo.gam", version: "1.0" });
    equal(outcome.ok, false);
    if (!outcome.ok) {
      match(outcome.message, /still holds edits for Main\/demo\.gam/);
      match(outcome.message, /does not save them for you/);
    }
    equal(opened.document.getSnapshot().dirty, false, "packaging never wrote a document");
    deepEqual(host.bytesOf("Main/demo.gam"), before, "the file on disk is unchanged");
  } finally {
    unregister();
    workspace.dispose();
  }
});

test("packaging refuses a view's held draft text even when the snapshot is clean", async () => {
  const { host, workspace, services } = packageHost(authoredFiles());
  const opened = await workspace.open("Main/demo.gam");
  ok(opened.ok);
  if (!opened.ok) return;
  const unregister = workspace.pendingEdits(opened.document).register({ busy: () => false, idle: async () => {}, holdsDraft: () => true });
  try {
    equal(opened.document.getSnapshot().dirty, false, "typed text is not applied to the document");
    const before = host.bytesOf("Main/demo.gam");
    const outcome = await prepareGamePackage({ projectId: "memory-project", signal: new AbortController().signal, checkInputState: null, workspace, services, mainPath: "Main/demo.gam", version: "1.0" });
    equal(outcome.ok, false);
    if (!outcome.ok) {
      match(outcome.message, /still holds edits for Main\/demo\.gam/);
      match(outcome.message, /does not save them for you/);
    }
    equal(opened.document.getSnapshot().dirty, false, "packaging never applied or wrote the draft");
    deepEqual(host.bytesOf("Main/demo.gam"), before, "the file on disk is unchanged");
  } finally {
    unregister();
    workspace.dispose();
  }
});

test("game setup is one reviewed ZIP containing the unchanged package, matching descriptor, and instructions", async () => {
  const { workspace, services } = packageHost(authoredFiles());
  const preparedPackage = await prepareGamePackage({ projectId: "memory-project", signal: new AbortController().signal, checkInputState: null, workspace, services, mainPath: "Main/demo.gam", version: "1.2.3" });
  ok(preparedPackage.ok, preparedPackage.ok ? "" : preparedPackage.message);
  const originalPackage = preparedPackage.value.package.bytes.slice();
  const originalDescriptor = preparedPackage.value.descriptor.bytes.slice();
  const setup = prepareGameSetup(preparedPackage.value);
  ok(setup.ok, setup.ok ? "" : setup.message);
  equal(setup.value.artifact.fileName, "A-Test-Game.setup.zip");
  const entries = readZip(setup.value.artifact.bytes, setup.value.artifact.fileName);
  ok(entries.ok, entries.ok ? "" : entries.error.message);
  deepEqual(entries.value.map(({ path }) => path), ["A-Test-Game.tpk", "A-Test-Game.tpk.json", "README.txt"]);
  deepEqual(entries.value[0]?.bytes, originalPackage);
  deepEqual(entries.value[1]?.bytes, originalDescriptor);
  match(utf8Decode(entries.value[2]!.bytes), /choose Install/);
  match(utf8Decode(entries.value[2]!.bytes), /cannot install or sign/);
  deepEqual(preparedPackage.value.package.bytes, originalPackage);
  deepEqual(preparedPackage.value.descriptor.bytes, originalDescriptor);
  workspace.dispose();
});

const nativeScene = (width: number): Uint8Array => utf8Encode(`contract: scene
version: 1.0.0-pre.2
projection: 2d
size: {width: ${width}, height: 1}
floors: [{id: ground}]
start: {x: 16, y: 31, floor: ground}
`);

for (const root of ["", "Game/Example/"]) {
  test(`packaging refuses a stale board under ${root}Boards/ after the scene source was saved and closed`, async () => {
    const scenePath = `${root}Boards/start.tkrscn`;
    const { host, workspace, services } = packageHost({
      "Main/demo.gam": authoredMain(""),
      ...(root === "" ? {} : { "Boards/start.brd": exampleBoard(4) }),
      [scenePath]: nativeScene(1),
    });
    const ownership = createSceneBuildOwnership({ fs: host.fs, history: workspace.history, storage: createSceneBuildOwnershipStorage(host.fs) });
    const saveBuild = async () => {
      const result = await prepareTerrainSceneProject({ projectId: "memory-project", signal: new AbortController().signal, checkInputState: null, fs: host.fs, scenePath, ownership });
      ok(result.ok);
      ok((await writePreparedTerrainSceneProject(result, ownership)).ok);
    };
    const prepare = () => prepareGamePackage({ projectId: "memory-project", signal: new AbortController().signal, checkInputState: null, workspace, services, mainPath: "Main/demo.gam", version: "1" });
    const boardPath = `${root}Boards/start.brd`;
    await saveBuild();
    const fresh = await prepare();
    ok(fresh.ok);
    ok(fresh.value.includedFiles.includes(boardPath));
    await host.fs.write(scenePath, nativeScene(2));
    const stale = await prepare();
    ok(!stale.ok, `The package would ship stale bytes for ${boardPath}`);
    ok(stale.message.includes(`${boardPath} is missing or out of date`));
    await saveBuild();
    ok((await prepare()).ok);
    workspace.dispose();
  });
}

test("a changed tileset declaration makes a reviewed scene build stale before any output is written", async () => {
  const scenePath = "Boards/start.tkrscn";
  const tilesetPath = "Tiles/bank.tkrtst";
  const tilePath = "Tiles/bank.tkrtle";
  const tileset = `contract: tileset\nversion: 1.0.0-pre.2\nname: Bank\nexpects: {projection: 2d, cellSize: [32, 32]}\ntiles: [{tile: ${tilePath}}]\noutputBinding: {target: Tiles/bank.tst, detail: 1, slots: [{slot: 1, tile: ${tilePath}}]}\n`;
  const scene = utf8Decode(nativeScene(1)).replace("floors: [{id: ground}]", `floors: [{id: ground, tiles: [[1, 1]]}]\ntilePalette: [{}, {tile: ${tilePath}}]`);
  const { host, workspace } = packageHost({
    [scenePath]: utf8Encode(scene),
    [tilesetPath]: utf8Encode(tileset),
    [tilePath]: utf8Encode(`contract: tile\nversion: 1.0.0-pre.1\nname: Bank\nprojection: 2d\nrole: floor\nvisual: {transparent: {mode: alpha}, sample: {file: Tiles/sheet.png, rect: [0, 0, 32, 32]}}\n`),
    "Tiles/sheet.png": encodeScenePng({ w: 32, h: 32, rgba: new Uint8Array(32 * 32 * 4).fill(255) }),
  });
  const ownership = createSceneBuildOwnership({ fs: host.fs, history: workspace.history, storage: createSceneBuildOwnershipStorage(host.fs) });
  const prepared = await prepareTerrainSceneProject({ projectId: "memory-project", signal: new AbortController().signal, checkInputState: null, fs: host.fs, scenePath, ownership });
  ok(prepared.ok, prepared.ok ? "" : JSON.stringify(prepared.problems));
  await host.fs.write(tilesetPath, utf8Encode(`${tileset}# Changed after review\n`));
  const written = await writePreparedTerrainSceneProject(prepared, ownership);
  ok(!written.ok);
  match(written.message, /Tiles\/bank\.tkrtst changed on disk/);
  ok(!(await host.fs.read("Boards/start.brd")).ok && !(await host.fs.read("Tiles/bank.tst")).ok, "a stale input never published output");
  workspace.dispose();
});

test("package preflight refuses a case-aliased managed pending marker", async () => {
  const scenePath = "Boards/start.tkrscn";
  const tilesetPath = "Tiles/bank.tkrtst";
  const tilePath = "Tiles/bank.tkrtle";
  const sourcePath = "Art/managed.tkrart";
  const png = encodeScenePng({ w: 32, h: 32, rgba: new Uint8Array(32 * 32 * 4).fill(255) });
  const imagePath = "Bitmap/managed.png";
  const artwork = {
    contract: "artwork-source", version: "1.0.0-pre.1", canvas: [32, 32],
    layers: [{ id: "ink", name: "Ink", visible: true, opacity: 255 }],
    regions: [{ id: "cell", name: "Cell" }],
    frames: [{ id: "still", name: "Still", durationMs: 100, cels: [], regions: [{ region: "cell", rect: [0, 0, 32, 32] }], recipe: { inputs: [{ sample: { file: imagePath, rect: [0, 0, 32, 32] }, offset: [0, 0] }] }, overrides: [] }],
    retired: { layers: [], frames: [], regions: [] },
  };
  const tileset = {
    contract: "tileset", version: "1.0.0-pre.2", name: "Bank",
    expects: { projection: "2d", cellSize: [32, 32] },
    tiles: [{ tile: tilePath }],
    outputBinding: { target: "Tiles/bank.tst", detail: 1, slots: [{ slot: 1, tile: tilePath }] },
  };
  const tile = {
    contract: "tile", version: "1.0.0-pre.1", name: "Bank", projection: "2d", role: "floor",
    visual: { transparent: { mode: "alpha" }, sample: { source: sourcePath, frame: "still", region: "cell" } },
  };
  const scene = utf8Decode(nativeScene(1)).replace(
    "floors: [{id: ground}]",
    `floors: [{id: ground, tiles: [[1, 1]]}]\ntilePalette: [{}, {tile: ${tilePath}}]`,
  );
  const { host, workspace, services } = packageHost({
    "Main/demo.gam": authoredMain(""),
    [scenePath]: utf8Encode(scene),
    [tilesetPath]: utf8Encode(JSON.stringify(tileset)),
    [tilePath]: utf8Encode(JSON.stringify(tile)),
    [sourcePath]: utf8Encode(JSON.stringify(artwork)),
    [imagePath]: png,
  });
  const ownership = createSceneBuildOwnership({ fs: host.fs, history: workspace.history, storage: createSceneBuildOwnershipStorage(host.fs) });
  const prepared = await prepareTerrainSceneProject({ projectId: "memory-project", signal: new AbortController().signal, checkInputState: null, fs: host.fs, scenePath, ownership });
  ok(prepared.ok, prepared.ok ? "" : JSON.stringify(prepared.problems));
  ok((await writePreparedTerrainSceneProject(prepared, ownership)).ok);
  const beforeMarker = await prepareGamePackage({ projectId: "memory-project", signal: new AbortController().signal, checkInputState: null, workspace, services, mainPath: "Main/demo.gam", version: "1" });
  ok(beforeMarker.ok, beforeMarker.ok ? "" : beforeMarker.message);
  const managedOutput = prepared.built.outputs.find(({ provenance }) => provenance !== null);
  ok(managedOutput !== undefined);
  const marker = `.tkr-history/scene-build/${createHash("sha256").update(managedOutput.path.toLowerCase()).digest("hex")}.pending`;
  await host.fs.write(marker.toUpperCase(), utf8Encode("pending\n"));
  const outcome = await prepareGamePackage({ projectId: "memory-project", signal: new AbortController().signal, checkInputState: null, workspace, services, mainPath: "Main/demo.gam", version: "1" });
  ok(!outcome.ok);
  ok(outcome.message.includes("pending write"));
  workspace.dispose();
});

test("file-only suffix exclusions do not discard folders whose names use editor-only extensions", async () => {
  const { workspace, services } = packageHost({
    ...authoredFiles(),
    "Bitmap/menu.tkrtst/background.png": utf8Encode("background image"),
  });
  const outcome = await prepareGamePackage({ projectId: "memory-project", signal: new AbortController().signal, checkInputState: null, workspace, services, mainPath: "Main/demo.gam", version: "1" });
  ok(outcome.ok, outcome.ok ? "" : outcome.message);
  ok(outcome.value.includedFiles.includes("Bitmap/menu.tkrtst/background.png"));
  workspace.dispose();
});

test("preflight excludes every reserved export while retaining package assets elsewhere after project edits", async () => {
  const files = {
    ...authoredFiles(),
    "Main/demo.gam": authoredMain("start.prg", "start.brd", "", "Edited Game"),
    ".tkr-exports/Edited-Game.tpk": utf8Encode("previous archive"),
    ".tkr-exports/Edited-Game.tpk.json": utf8Encode("previous descriptor"),
    ".tkr-exports/older/another.tpk": utf8Encode("another prior archive"),
    ".tkr-exports/older/another.tpk.json": utf8Encode("another prior descriptor"),
    "Misc/catalogue.tpk": utf8Encode("ordinary project data"),
    "Misc/catalogue.tpk.json": utf8Encode("ordinary project metadata"),
  };
  const { workspace, services } = packageHost(files);
  const outcome = await prepareGamePackage({ projectId: "memory-project", signal: new AbortController().signal, checkInputState: null, workspace, services, mainPath: "Main/demo.gam", version: "2" });
  ok(outcome.ok, outcome.ok ? "" : outcome.message);
  for (const path of [".tkr-exports/Edited-Game.tpk", ".tkr-exports/Edited-Game.tpk.json", ".tkr-exports/older/another.tpk", ".tkr-exports/older/another.tpk.json"]) {
    ok(!outcome.value.includedFiles.includes(path), `${path} should not be recursively packaged`);
    ok(outcome.value.excludedFiles.includes(path), `${path} should be reported as excluded`);
  }
  ok(outcome.value.includedFiles.includes("Misc/catalogue.tpk"));
  ok(outcome.value.includedFiles.includes("Misc/catalogue.tpk.json"));
  workspace.dispose();
});

test("preflight accepts an empty optional startup program without a program asset", async () => {
  const files = Object.fromEntries(Object.entries(authoredFiles("", "start.brd")).filter(([path]) => path !== "Prg/start.prg"));
  const { workspace, services } = packageHost(files);
  const outcome = await prepareGamePackage({ projectId: "memory-project", signal: new AbortController().signal, checkInputState: null, workspace, services, mainPath: "Main/demo.gam", version: "1" });
  ok(outcome.ok, outcome.ok ? "" : outcome.message);
  ok(!outcome.value.includedFiles.some((path) => path.startsWith("Prg/")));
  workspace.dispose();
});

test("preflight refuses a missing startup program or initial board", async () => {
  for (const [files, missingLabel] of [
    [authoredFiles("missing.prg"), "startup program"],
    [authoredFiles("start.prg", "missing.brd"), "initial board"],
    [{ ...authoredFiles(), "Main/demo.gam": authoredMain("start.prg", "start.brd", "missing.tem") }, "initial character"],
  ] as const) {
    const { workspace, services } = packageHost(files);
    const outcome = await prepareGamePackage({ projectId: "memory-project", signal: new AbortController().signal, checkInputState: null, workspace, services, mainPath: "Main/demo.gam", version: "1" });
    equal(outcome.ok, false);
    if (!outcome.ok) ok(outcome.message.includes(missingLabel), outcome.message);
    workspace.dispose();
  }
});
test("preflight checks a declared initial character and includes it when present", async () => {
  const files = {
    ...authoredFiles(),
    "Main/demo.gam": authoredMain("start.prg", "start.brd", "hero.tem"),
    "Chrs/hero.tem": utf8Encode("character"),
  };
  const { workspace, services } = packageHost(files);
  const outcome = await prepareGamePackage({ projectId: "memory-project", signal: new AbortController().signal, checkInputState: null, workspace, services, mainPath: "Main/demo.gam", version: "1" });
  ok(outcome.ok, outcome.ok ? "" : outcome.message);
  ok(outcome.value.includedFiles.includes("Chrs/hero.tem"));
  workspace.dispose();
});

test("preflight refuses symbolic links before reading through them", async () => {
  const { host, workspace, services } = packageHost(authoredFiles());
  const reads: string[] = [];
  const fs = {
    ...host.fs,
    async list(path: string) {
      return path === "" ? platformOk([{ name: "external", kind: "link" as const }]) : host.fs.list(path);
    },
    async read(path: string) {
      reads.push(path);
      return host.fs.read(path);
    },
  };
  const result = await prepareGamePackage({ projectId: "memory-project", signal: new AbortController().signal, checkInputState: null, workspace,
  services: { ...services, fs },
  mainPath: "Main/demo.gam",
  version: "1", });
  equal(result.ok, false);
  if (!result.ok) match(result.message, /symbolic link.*cannot follow symbolic links safely.*not packaged.*L23/);
  deepEqual(reads, []);
  workspace.dispose();
});

test("preflight refuses a directory replaced by a symbolic link during listing before reading outside files", async () => {
  const { host, workspace, services } = packageHost({
    ...authoredFiles(),
    "Data/original.bin": utf8Encode("inside"),
  });
  let dataStats = 0;
  const reads: string[] = [];
  const fs = {
    ...host.fs,
    async list(path: string) {
      return path === "Data" ? platformOk([{ name: "outside.bin", kind: "file" as const }]) : host.fs.list(path);
    },
    async stat(path: string) {
      if (path === "Data" && ++dataStats === 2) {
        return platformOk({ kind: "link" as const, size: 0, modifiedMs: 0, executable: false });
      }
      return host.fs.stat(path);
    },
    async read(path: string) {
      reads.push(path);
      return host.fs.read(path);
    },
  };
  const result = await prepareGamePackage({ projectId: "memory-project", signal: new AbortController().signal, checkInputState: null, workspace,
  services: { ...services, fs },
  mainPath: "Main/demo.gam",
  version: "1", });
  equal(result.ok, false);
  if (!result.ok) match(result.message, /symbolic link.*Data.*cannot follow symbolic links safely.*not packaged.*L23/);
  deepEqual(reads, []);
  workspace.dispose();
});

test("preflight checks listed file sizes before reading and rechecks the bytes returned", async () => {
  const first = packageHost(authoredFiles());
  let startupReads = 0;
  const tooLargeStatFs = {
    ...first.host.fs,
    async stat(path: string) {
      return path === "Prg/start.prg"
        ? platformOk({ kind: "file" as const, size: PACKAGE_LIMITS.maxEntryUncompressedBytes + 1, modifiedMs: 0, executable: false })
        : first.host.fs.stat(path);
    },
    async read(path: string) {
      if (path === "Prg/start.prg") startupReads += 1;
      return first.host.fs.read(path);
    },
  };
  const beforeRead = await prepareGamePackage({ projectId: "memory-project", signal: new AbortController().signal, checkInputState: null, workspace: first.workspace,
  services: { ...first.services, fs: tooLargeStatFs },
  mainPath: "Main/demo.gam",
  version: "1", });
  equal(beforeRead.ok, false);
  equal(startupReads, 0, "the host-reported oversized file is not read");
  first.workspace.dispose();

  const second = packageHost(authoredFiles());
  const reportedLength = new Proxy(new Uint8Array(), {
    get(target, property) {
      return property === "byteLength" ? PACKAGE_LIMITS.maxEntryUncompressedBytes + 1 : Reflect.get(target, property, target);
    },
  }) as Uint8Array;
  const tooLargeReadFs = {
    ...second.host.fs,
    async read(path: string) {
      return path === "Prg/start.prg" ? platformOk(reportedLength) : second.host.fs.read(path);
    },
  };
  const afterRead = await prepareGamePackage({ projectId: "memory-project", signal: new AbortController().signal, checkInputState: null, workspace: second.workspace,
  services: { ...second.services, fs: tooLargeReadFs },
  mainPath: "Main/demo.gam",
  version: "1", });
  equal(afterRead.ok, false);
  if (!afterRead.ok) match(afterRead.message, /Prg\/start\.prg exceeds the per-file package limit/);
  second.workspace.dispose();
});

test("a leaky inventory cannot hand the author an archive holding an excluded file: the produced bytes are checked (#2842)", async () => {
  const { workspace, services } = packageHost(authoredFiles("start.prg", "start.brd", "Prg/Script-Spec/startup.prg"));
  // Every excluded class is really present in the project and really reaches the inventory, as a broken filter would let it.
  const outcome = await prepareGamePackage({ projectId: "memory-project", signal: new AbortController().signal, checkInputState: null, workspace, services, mainPath: "Main/demo.gam", version: "1.2.3", inventoryFilter: () => false });
  ok(!outcome.ok, "the export is refused");
  for (const path of ["Main/other.gam", "Saved/save.sav", "Prg/smoke.spec.prg", "Prg/visual-fixtures.spec.prg", "Prg/Script-Spec/startup.prg", "Notes/editor.tkrscn", ".tkr-history/snapshot.bin", ".TKR-Tests/Boards/wall.brd", ".TKR-Tests/Prg/helper.prg", ".TKR-Tests/Prg/visual-fixtures.spec.prg"]) {
    ok(outcome.message.includes(path), `${path} is named in the refusal: ${outcome.message}`);
  }
  match(outcome.message, /archive it produced holds files that must never be packaged/);
  // Nothing was handed out: no package, no descriptor.
  deepEqual(Object.keys(outcome).includes("value"), false);
});

test("export refuses a launch reference it cannot resolve exactly", async () => {
  // The manifest validator rejects this spelling; export independently resolves literally, so prove that too.
  const { workspace, services } = packageHost({
    "Main/demo.gam": authoredMain("./boot.prg", "start.brd"),
    "Prg/boot.prg": utf8Encode("END\n"),
    "Boards/start.brd": exampleBoard(4),
  });
  const outcome = await prepareGamePackage({ projectId: "memory-project", signal: new AbortController().signal, checkInputState: null, workspace, services, mainPath: "Main/demo.gam", version: "1.0.0" });
  workspace.dispose();
  ok(!outcome.ok);
  if (!outcome.ok) match(outcome.message, /startup program/);
});

test("export accepts an ordinary initial board and refuses an editor-only one", async () => {
  const ordinary = packageHost({
    "Main/demo.gam": authoredMain("start.prg", "home.brd"),
    "Prg/start.prg": utf8Encode("END\n"),
    "Boards/home.brd": exampleBoard(4),
  });
  const accepted = await prepareGamePackage({ projectId: "memory-project", signal: new AbortController().signal, checkInputState: null, workspace: ordinary.workspace, services: ordinary.services, mainPath: "Main/demo.gam", version: "1.0.0" });
  ordinary.workspace.dispose();
  ok(accepted.ok, accepted.ok ? "" : accepted.message);

  const editorOnly = packageHost({
    // A non-scene editor-only type, so the refusal comes from launch inventory rather than scene compilation.
    "Main/demo.gam": authoredMain("start.prg", "home.tkrpack"),
    "Prg/start.prg": utf8Encode("END\n"),
    "Boards/home.tkrpack": utf8Encode("editor pack"),
  });
  const refused = await prepareGamePackage({ projectId: "memory-project", signal: new AbortController().signal, checkInputState: null, workspace: editorOnly.workspace, services: editorOnly.services, mainPath: "Main/demo.gam", version: "1.0.0" });
  editorOnly.workspace.dispose();
  ok(!refused.ok);
  if (!refused.ok) {
    match(refused.message, /initial board/);
    match(refused.message, /missing from the package inventory/);
  }
});

test("export applies the ASCII fold to editor-only names and keeps a distinct Unicode spelling", async () => {
  const host = packageHost({
    "Main/demo.gam": authoredMain("start.prg", "start.brd"),
    "Prg/start.prg": utf8Encode("END\n"),
    "Boards/start.brd": exampleBoard(4),
    "Notes/ascii.TKRSCN": utf8Encode("editor scene"),
    "Notes/unicode.t\u212Arscn": utf8Encode("not the same folded name"),
  });
  const outcome = await prepareGamePackage({ projectId: "memory-project", signal: new AbortController().signal, checkInputState: null, workspace: host.workspace, services: host.services, mainPath: "Main/demo.gam", version: "1.0.0" });
  host.workspace.dispose();
  ok(outcome.ok, outcome.ok ? "" : outcome.message);
  if (!outcome.ok) return;
  // Decode the exact archive, not the pre-write inventory.
  const archive = readZip(outcome.value.package.bytes, outcome.value.package.fileName);
  ok(archive.ok, archive.ok ? "" : archive.error.message);
  if (!archive.ok) return;
  const entries = new Map(archive.value.map((file) => [file.path, file.bytes]));
  ok(!entries.has("Notes/ascii.TKRSCN"), "ASCII case folds and is absent from the archive");
  const kept = entries.get("Notes/unicode.t\u212Arscn");
  ok(kept !== undefined, "the distinct Unicode spelling is present in the archive");
  if (kept !== undefined) deepEqual(Buffer.from(kept), Buffer.from(utf8Encode("not the same folded name")), "its exact bytes survive");
});
