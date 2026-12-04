// The `run` surface (AD-20, ADR 0022 D8): the three launches stay distinct, a launch the host cannot do is refused with
// its reason, a file the launch names that the project lacks is refused by name, and a run is given a frozen copy of the
// saved files with a snapshot that identifies them by SHA-256.
import { test } from "node:test";
import { createHash } from "node:crypto";
import { deepEqual, equal, notDeepEqual, notEqual, ok } from "node:assert/strict";
import { platformError, platformOk, prepareBoardLaunch, prepareRun, prepareSceneLaunch, type BoardLaunch, type GameLaunch, type ProgramLaunch, type ReadSignal, type RunStatus } from "../src/index.ts";
import { createMemoryPlatformServices } from "../src/testing.ts";

const text = (value: string): Uint8Array => new Uint8Array([...value].map((character) => character.charCodeAt(0)));
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const FILES = {
  "Main/game.gam": text("main"),
  "Boards/start.brd": text("start board"),
  "Boards/cave.brd": text("cave board"),
  "Prg/hello.prg": text("mwin(\"hi\");"),
  "Prg/sys_test.prg": text("creator's own program"),
  "Chrs/hero.tem": text("hero"),
  "Bitmap/window.png": text("window"),
};
const ALL_RUNS = ["runGame", "runBoard", "runProgram"] as const;
const game: GameLaunch = { kind: "game", main: "Main/game.gam", projectFolder: "" };
const program: ProgramLaunch = {
  kind: "program",
  main: "Main/game.gam",
  projectFolder: "",
  program: "Prg/hello.prg",
  fixture: { id: "editor test settings", font: "Arial", fontSize: 14, windowGraphic: "Bitmap/window.png", party: ["Chrs/hero.tem"], start: { board: "Boards/cave.brd", x: 9, y: 5, layer: 1 } },
};

test("a game run records its kind, the main file's SHA-256 and a manifest over the rest, and no start", async () => {
  const host = createMemoryPlatformServices({ files: FILES, capabilities: ALL_RUNS });
  ok(host.run);
  const started = await host.run.startGame(game);
  ok(started.ok);
  const snapshot = started.value.snapshot;
  equal(snapshot.kind, "game");
  equal(snapshot.project, "memory-project");
  deepEqual(snapshot.targets, [{ path: "Main/game.gam", sha256: sha(FILES["Main/game.gam"]) }]);
  equal(snapshot.manifestFiles, 6);
  equal(snapshot.start, null);
  deepEqual(snapshot.party, []);
  equal(snapshot.seed, 0);
  equal(snapshot.fixture, null);
  equal(snapshot.runner, "memory-runner");
  equal(started.value.status().state, "running");
});

test("game, board and program launches are distinct: each records its own kind, targets and start", async () => {
  const host = createMemoryPlatformServices({ files: FILES, capabilities: ALL_RUNS });
  const board = await host.run!.startGame({ kind: "board", main: "Main/game.gam", projectFolder: "", start: { board: "boards/START.brd", x: 3, y: 4, layer: 1 }, party: ["Chrs/hero.tem"], seed: 7, expectedFiles: null });
  ok(board.ok);
  equal(board.value.snapshot.kind, "board");
  deepEqual(board.value.snapshot.targets.map((target) => target.path), ["Main/game.gam", "Boards/start.brd"], "paths are reported as stored");
  deepEqual(board.value.snapshot.start, { board: "Boards/start.brd", x: 3, y: 4, layer: 1 }, "a board launch identifies where it starts");
  deepEqual(board.value.snapshot.party, ["Chrs/hero.tem"]);
  equal(board.value.snapshot.seed, 7);

  const tested = await host.run!.startProgram(program);
  ok(tested.ok);
  equal(tested.value.snapshot.kind, "program");
  deepEqual(tested.value.snapshot.targets, [
    { path: "Main/game.gam", sha256: sha(FILES["Main/game.gam"]) },
    { path: "Prg/hello.prg", sha256: sha(FILES["Prg/hello.prg"]) },
    { path: "Boards/cave.brd", sha256: sha(FILES["Boards/cave.brd"]) },
  ]);
  equal(tested.value.snapshot.fixture, "editor test settings");
  equal(tested.value.snapshot.manifestFiles, 4);
  notEqual(board.value.snapshot.manifest, tested.value.snapshot.manifest, "different targets leave different files in the manifest");
});

test("program snapshots retain the complete fixture, including every setting that changes execution", async () => {
  const host = createMemoryPlatformServices({ files: FILES, capabilities: ALL_RUNS });
  const first = await host.run!.startProgram(program);
  ok(first.ok);
  deepEqual(first.value.snapshot.fixtureSettings, program.fixture);
  for (const fixture of [
    { ...program.fixture, font: "Another Font" },
    { ...program.fixture, fontSize: 18 },
    { id: program.fixture.id, font: "Arial", fontSize: 14, party: program.fixture.party, start: program.fixture.start! },
  ]) {
    const other = await host.run!.startProgram({ ...program, fixture });
    ok(other.ok);
    notDeepEqual(other.value.snapshot, first.value.snapshot);
    equal(other.value.snapshot.fixture, first.value.snapshot.fixture, "the reference is preserved even when its contents change");
  }
});

test("a scene fixture uses saved program text and documented setup without writing a project program", () => {
  const prepared = prepareSceneLaunch(program, new Map(Object.entries(FILES)));
  ok(prepared.ok);
  equal(prepared.value.board, "Boards/cave.brd");
  equal(prepared.value.program, 'Font("Arial")\nFontSize(14)\nWinGraphic("Bitmap/window.png")\nAddPlayer("Chrs/hero.tem")\nSend("Boards/cave.brd",9,5,1)\nmwin("hi");\n');
  const boardless = prepareSceneLaunch({ ...program, fixture: { id: "none", party: [] } }, new Map(Object.entries(FILES)));
  ok(!boardless.ok);
  equal(boardless.error.code, "unavailable");
  const injected = prepareSceneLaunch({ ...program, fixture: { ...program.fixture, font: 'bad")\nQuit(' } }, new Map(Object.entries(FILES)));
  ok(!injected.ok);
  equal(injected.error.code, "invalid-request");
});

test("a board scene uses only ordered character additions and the board's pixel-aware start position", () => {
  const launch: BoardLaunch = {
    kind: "board",
    main: "Main/game.gam",
    projectFolder: "Game/demo/",
    start: { board: "Game/demo/Boards/village.brd", x: 0, y: 0, layer: 1 },
    party: ["Game/demo/Chrs/lead.tem", "Game/demo/Chrs/companion.tem"],
    expectedFiles: null,
  };
  const prepared = prepareBoardLaunch(launch);
  ok(prepared.ok);
  equal(prepared.value.board, "Boards/village.brd");
  equal(prepared.value.program, 'AddPlayer("Chrs/lead.tem")\nAddPlayer("Chrs/companion.tem")\nSend("Boards/village.brd",0,0,1)\n');

  const refused = [
    { ...launch, party: [] },
    { ...launch, party: ["Chrs/hero.tem", "chrs/HERO.TEM"] },
    { ...launch, party: ["Chrs/hero.png"] },
    { ...launch, party: ["a.tem", "b.tem", "c.tem", "d.tem", "e.tem", "f.tem"] },
    { ...launch, party: ['Chrs/bad")\\nQuit("x.tem'] },
  ];
  for (const invalid of refused) {
    const result = prepareBoardLaunch(invalid);
    ok(!result.ok);
    equal(result.error.code, "invalid-request");
  }
});

test("run preparation refuses an empty, duplicate, oversized or non-character board party", async () => {
  const host = createMemoryPlatformServices({ files: FILES, capabilities: ALL_RUNS });
  const base: BoardLaunch = {
    kind: "board",
    main: "Main/game.gam",
    projectFolder: "",
    start: { board: "Boards/start.brd", x: 1, y: 1, layer: 1 },
    party: ["Chrs/hero.tem"],
    expectedFiles: null,
  };
  const invalid: BoardLaunch[] = [
    { ...base, party: [] },
    { ...base, party: ["Chrs/hero.tem", "chrs/HERO.TEM"] },
    { ...base, party: ["Chrs/hero.png"] },
    { ...base, party: ["a.tem", "b.tem", "c.tem", "d.tem", "e.tem", "f.tem"] },
  ];
  for (const launch of invalid) {
    const result = await host.run!.startGame(launch);
    ok(!result.ok);
    equal(result.error.code, "invalid-request");
  }
  equal(host.runs.length, 0);
});

test("a launch the host does not declare is refused with its reason, and nothing runs", async () => {
  const host = createMemoryPlatformServices({ files: FILES, capabilities: ["runGame"], runRefusal: "its runner boots only from the main file." });
  const refused = await host.run!.startProgram(program);
  ok(!refused.ok);
  equal(refused.error.code, "unavailable");
  equal(refused.error.message, "This host cannot run a program test: its runner boots only from the main file.");
  equal(host.runs.length, 0);
  equal(createMemoryPlatformServices({ files: FILES }).run, undefined, "a host that runs nothing has no run surface");
});

test("a file the launch names that the project lacks is refused by name", async () => {
  const host = createMemoryPlatformServices({ files: FILES, capabilities: ALL_RUNS });
  const missingBoard = await host.run!.startGame({ kind: "board", main: "Main/game.gam", projectFolder: "", start: { board: "Boards/gone.brd", x: 1, y: 1, layer: 1 }, party: ["Chrs/hero.tem"], expectedFiles: null });
  ok(!missingBoard.ok);
  equal(missingBoard.error.code, "not-found");
  equal(missingBoard.error.message, "The run needs the board Boards/gone.brd, which the project does not have.");
  const missingGraphic = await host.run!.startProgram({ ...program, fixture: { ...program.fixture, windowGraphic: "Bitmap/none.png" } });
  ok(!missingGraphic.ok);
  equal(missingGraphic.error.message, "The run needs the fixture window graphic Bitmap/none.png, which the project does not have.");
  const badStart = await host.run!.startGame({ kind: "board", main: "Main/game.gam", projectFolder: "", start: { board: "Boards/start.brd", x: -1, y: 1, layer: 1 }, party: ["Chrs/hero.tem"], expectedFiles: null });
  ok(!badStart.ok);
  equal(badStart.error.code, "invalid-request");
  equal(host.runs.length, 0);
});

test("a run keeps the bytes it was given: a later save neither reaches it nor keeps its snapshot", async () => {
  const host = createMemoryPlatformServices({ files: FILES, capabilities: ALL_RUNS });
  const first = await host.run!.startGame(game);
  ok(first.ok);
  ok((await host.fs.write("Boards/start.brd", text("edited board"))).ok);
  deepEqual(host.runs[0]!.files.get("Boards/start.brd"), FILES["Boards/start.brd"], "no hot reload (D8.4)");
  const second = await host.run!.startGame(game);
  ok(second.ok);
  deepEqual(second.value.snapshot.targets, first.value.snapshot.targets, "the main file did not change");
  notEqual(second.value.snapshot.manifest, first.value.snapshot.manifest, "the edited board changes the manifest, so the runs are told apart");
});

test("a start position follows its board's coordinate unit: 0 is refused on tile boards, allowed on pixel boards, and an unreadable board is refused", async () => {
  const units: Record<string, "tile" | "pixel" | null> = { "start board": "tile", "cave board": "pixel", broken: null };
  const host = createMemoryPlatformServices({
    files: { ...FILES, "Boards/broken.brd": text("broken") },
    capabilities: ALL_RUNS,
    startUnit: (bytes) => units[String.fromCharCode(...bytes)] ?? null,
  });
  const board = (start: BoardLaunch["start"]): BoardLaunch => ({ kind: "board", main: "Main/game.gam", projectFolder: "", start, party: ["Chrs/hero.tem"], expectedFiles: null });
  const tileZero = await host.run!.startGame(board({ board: "Boards/start.brd", x: 0, y: 1, layer: 1 }));
  ok(!tileZero.ok);
  equal(tileZero.error.code, "invalid-request");
  equal(tileZero.error.message, "The start's x is a one-based tile coordinate on Boards/start.brd, so it must be at least 1; it is 0.");
  const fixtureZero = await host.run!.startProgram({ ...program, fixture: { ...program.fixture, start: { board: "Boards/start.brd", x: 1, y: 0, layer: 1 } } });
  ok(!fixtureZero.ok);
  equal(fixtureZero.error.message, "The fixture start's y is a one-based tile coordinate on Boards/start.brd, so it must be at least 1; it is 0.");
  const unreadable = await host.run!.startGame(board({ board: "Boards/broken.brd", x: 1, y: 1, layer: 1 }));
  ok(!unreadable.ok);
  equal(unreadable.error.message, "The start board Boards/broken.brd is not a readable board file.");
  equal(host.runs.length, 0);
  ok((await host.run!.startGame(board({ board: "Boards/start.brd", x: 1, y: 1, layer: 1 }))).ok, "the first tile is (1, 1)");
  const pixelOrigin = await host.run!.startGame(board({ board: "Boards/cave.brd", x: 0, y: 0, layer: 1 }));
  ok(pixelOrigin.ok, "a pixel board's origin is (0, 0)");
  deepEqual(pixelOrigin.value.snapshot.start, { board: "Boards/cave.brd", x: 0, y: 0, layer: 1 });
});

test("a board party of five distinct characters starts in order, and a missing member is refused by name", async () => {
  const members = ["Chrs/e.tem", "Chrs/a.tem", "Chrs/d.tem", "Chrs/b.tem", "Chrs/c.tem"];
  const host = createMemoryPlatformServices({ files: { ...FILES, ...Object.fromEntries(members.map((path) => [path, text(path)])) }, capabilities: ALL_RUNS });
  const launch: BoardLaunch = { kind: "board", main: "Main/game.gam", projectFolder: "", start: { board: "Boards/start.brd", x: 1, y: 1, layer: 1 }, party: members, expectedFiles: null };
  const five = await host.run!.startGame(launch);
  ok(five.ok);
  deepEqual(five.value.snapshot.party, members, "the party keeps the chosen order; the first member leads");
  const missing = await host.run!.startGame({ ...launch, party: ["Chrs/a.tem", "Chrs/gone.tem"] });
  ok(!missing.ok);
  equal(missing.error.code, "not-found");
  equal(missing.error.message, "The run needs the party member Chrs/gone.tem, which the project does not have.");
  equal(host.runs.length, 1);
});

test("the manifest is SHA-256 over sorted, length-prefixed (path, hash) records", async () => {
  const host = createMemoryPlatformServices({ files: { "Main/game.gam": text("main"), "b": text("B"), "a/c": text("C") } });
  const prepared = await prepareRun(host.fs, game, { projectId: "memory-project", runner: "test", startUnit: () => "tile", guard: null });
  ok(prepared.ok);
  const field = (value: string): string => `${value.length}:${value}`;
  const records = [`${field("b")}${field(sha(text("B")))}`, `${field("a/c")}${field(sha(text("C")))}`].sort();
  equal(prepared.value.snapshot.manifest, sha(text(records.map(field).join(""))));
});

test("board Play refuses a changed, removed, or case-renamed generated artifact in the frozen run copy", async () => {
  const path = "Tiles/pond.tst";
  const original = text("tiles from the verified build");
  const host = createMemoryPlatformServices({ files: { ...FILES, [path]: original }, capabilities: ALL_RUNS });
  const launch: BoardLaunch = {
    kind: "board", main: "Main/game.gam", projectFolder: "", start: { board: "Boards/start.brd", x: 1, y: 1, layer: 1 }, party: ["Chrs/hero.tem"],
    expectedFiles: [{ path, sha256: sha(original), readLimit: null }, { path: "Boards/start.brd", sha256: sha(FILES["Boards/start.brd"]), readLimit: null }],
  };
  ok((await host.run!.startGame(launch)).ok);
  await host.fs.write(path, text("new tiles that were not verified"));
  const stale = await host.run!.startGame(launch);
  ok(!stale.ok);
  equal(stale.error.message, `${path} changed after the scene build. Save the scene and try Play again.`);
  await host.fs.delete(path);
  ok(!(await host.run!.startGame(launch)).ok);
  const alias = "Tiles/POND.tst";
  await host.fs.write(alias, original);
  const renamed = await host.run!.startGame(launch);
  ok(!renamed.ok);
  equal(renamed.error.message, `${path} changed after the scene build. Save the scene and try Play again.`);
  await host.fs.delete(alias);
  await host.fs.write(path, original);
  await host.fs.write("Boards/start.brd", text("different but readable board"));
  const changedBoard = await host.run!.startGame(launch);
  ok(!changedBoard.ok);
  equal(changedBoard.error.message, "Boards/start.brd changed after the scene build. Save the scene and try Play again.");
  equal(host.runs.length, 1, "no unverified run was opened");
});
test("bounded build receipts refuse growth without falling back to a whole-file read", async () => {
  const path = "Tiles/pond.tst";
  const original = text("pond");
  const host = createMemoryPlatformServices({ files: { ...FILES, [path]: original } });
  ok((await host.fs.write(path, text("pond grew after preflight"))).ok);
  let wholeReceiptReads = 0;
  let boundedReads = 0;
  const fs = {
    list: (folder: string) => host.fs.list(folder),
    readProject(projectId: string, filePath: string) {
      if (filePath === path) wholeReceiptReads += 1;
      return host.fs.readProject(projectId, filePath);
    },
    readProjectBounded(projectId: string, filePath: string, maxBytes: number, signal: ReadSignal) {
      if (filePath === path) boundedReads += 1;
      return host.fs.readProjectBounded(projectId, filePath, maxBytes, signal);
    },
  };
  const launch: BoardLaunch = {
    kind: "board", main: "Main/game.gam", projectFolder: "", start: { board: "Boards/start.brd", x: 1, y: 1, layer: 1 }, party: ["Chrs/hero.tem"],
    expectedFiles: [{ path, sha256: sha(original), readLimit: original.byteLength }],
  };
  const result = await prepareRun(fs, launch, { projectId: "memory-project", runner: "test", startUnit: () => "tile", guard: null });
  ok(!result.ok);
  equal(result.error.code, "invalid-request");
  equal(boundedReads, 1);
  equal(wholeReceiptReads, 0);
  ok((await host.fs.write(path, text("gone"))).ok);
  const sameLengthChange = await prepareRun(fs, launch, { projectId: "memory-project", runner: "test", startUnit: () => "tile", guard: null });
  ok(!sameLengthChange.ok);
  equal(sameLengthChange.error.code, "invalid-request");
  equal(boundedReads, 2);
  equal(wholeReceiptReads, 0);
});

test("an expected-absent path refuses both a folded file alias and a directory", async () => {
  const host = createMemoryPlatformServices({ files: FILES, capabilities: ALL_RUNS });
  const absent: BoardLaunch = {
    kind: "board", main: "Main/game.gam", projectFolder: "", start: { board: "Boards/start.brd", x: 1, y: 1, layer: 1 }, party: ["Chrs/hero.tem"],
    expectedFiles: [{ path: "Generated/Pending", sha256: null, readLimit: null }],
  };
  const aliasHost = createMemoryPlatformServices({ files: { ...FILES, "generated/pending": text("present") }, capabilities: ALL_RUNS });
  const alias = await aliasHost.run!.startGame(absent);
  ok(!alias.ok);
  equal(alias.error.code, "invalid-request");
  ok((await host.fs.createFolder("Generated/Pending")).ok);
  const directory = await host.run!.startGame(absent);
  ok(!directory.ok);
  equal(directory.error.code, "invalid-request");
});

test("cancellation after inventory prevents all project body reads", async () => {
  const host = createMemoryPlatformServices({ files: FILES });
  let cancelled = false;
  let lists = 0;
  let reads = 0;
  const signal: ReadSignal = {
    get aborted() { return cancelled; },
    addEventListener() {},
    removeEventListener() {},
  };
  const fs = {
    list(folder: string) {
      lists += 1;
      const result = host.fs.list(folder);
      cancelled = true;
      return result;
    },
    readProject(projectId: string, path: string) {
      reads += 1;
      return host.fs.readProject(projectId, path);
    },
    readProjectBounded: host.fs.readProjectBounded,
  };
  const result = await prepareRun(fs, game, {
    projectId: "memory-project",
    runner: "test",
    startUnit: () => "tile",
    guard: { check: () => platformOk(undefined), signal },
  });
  ok(!result.ok);
  equal(result.error.code, "io-error");
  equal(lists, 1);
  equal(reads, 0);
});
test("invalid receipt shapes and collisions refuse before project capture; zero-byte bounds remain valid", async () => {
  const host = createMemoryPlatformServices({ files: FILES });
  let lists = 0;
  let reads = 0;
  const fs = {
    list(folder: string) { lists += 1; return host.fs.list(folder); },
    readProject(projectId: string, path: string) { reads += 1; return host.fs.readProject(projectId, path); },
    readProjectBounded: host.fs.readProjectBounded,
  };
  const receipts: readonly unknown[][] = [
    [{ path: "../outside", sha256: "a".repeat(64), readLimit: null }],
    [{ path: "Tiles/a", sha256: "a".repeat(64), readLimit: null }, { path: "tiles/A", sha256: "b".repeat(64), readLimit: null }],
    [{ path: "Tiles/a", sha256: null, readLimit: 1 }],
    [{ path: "Tiles/a", sha256: "invalid", readLimit: null }],
    [{ path: "Tiles/a", sha256: "a".repeat(64), readLimit: -1 }],
    [{ path: "Tiles/a", sha256: "a".repeat(64) }],
  ];
  for (const expectedFiles of receipts) {
    const launch = {
      kind: "board", main: "Main/game.gam", projectFolder: "", start: { board: "Boards/start.brd", x: 1, y: 1, layer: 1 },
      party: ["Chrs/hero.tem"], expectedFiles,
    } as unknown as BoardLaunch;
    const result = await prepareRun(fs, launch, { projectId: "memory-project", runner: "test", startUnit: () => "tile", guard: null });
    ok(!result.ok);
    equal(result.error.code, "invalid-request");
  }
  equal(lists, 0);
  equal(reads, 0);

  const emptyPath = "Tiles/empty.tst";
  const emptyHost = createMemoryPlatformServices({ files: { ...FILES, [emptyPath]: new Uint8Array() } });
  const emptyLaunch: BoardLaunch = {
    kind: "board", main: "Main/game.gam", projectFolder: "", start: { board: "Boards/start.brd", x: 1, y: 1, layer: 1 }, party: ["Chrs/hero.tem"],
    expectedFiles: [{ path: emptyPath, sha256: sha(new Uint8Array()), readLimit: 0 }],
  };
  const empty = await prepareRun(emptyHost.fs, emptyLaunch, { projectId: "memory-project", runner: "test", startUnit: () => "tile", guard: null });
  ok(empty.ok);
  equal(empty.value.files.get(emptyPath)?.byteLength, 0);
});



test("expected absence is rechecked after body capture", async () => {
  const host = createMemoryPlatformServices({ files: FILES });
  const path = "Generated/Pending";
  const launch: BoardLaunch = {
    kind: "board", main: "Main/game.gam", projectFolder: "", start: { board: "Boards/start.brd", x: 1, y: 1, layer: 1 }, party: ["Chrs/hero.tem"],
    expectedFiles: [{ path, sha256: null, readLimit: null }],
  };
  const fs = {
    list: (folder: string) => host.fs.list(folder),
    async readProject(projectId: string, filePath: string) {
      const read = await host.fs.readProject(projectId, filePath);
      if (filePath === "Main/game.gam") {
        await host.fs.createFolder("Generated");
        await host.fs.write(path, text("late"));
      }
      return read;
    },
    readProjectBounded: host.fs.readProjectBounded,
  };
  const result = await prepareRun(fs, launch, { projectId: "memory-project", runner: "test", startUnit: () => "tile", guard: null });
  ok(!result.ok);
  equal(result.error.code, "invalid-request");
});

for (const invalidation of ["list", "read", "hash"] as const) test(`a null-signal guard stops after ${invalidation}`, async () => {
  const host = createMemoryPlatformServices({ files: FILES });
  let valid = true;
  let lists = 0;
  let reads = 0;
  let hashes = 0;
  const fs = {
    async list(folder: string) {
      lists += 1;
      const result = await host.fs.list(folder);
      if (invalidation === "list") valid = false;
      return result;
    },
    async readProject(projectId: string, path: string) {
      reads += 1;
      const result = await host.fs.readProject(projectId, path);
      if (invalidation === "read") valid = false;
      return result;
    },
    readProjectBounded: host.fs.readProjectBounded,
  };
  const result = await prepareRun(fs, game, {
    projectId: "memory-project", runner: "test", startUnit: () => "tile",
    sha256: async (bytes) => {
      hashes += 1;
      if (invalidation === "hash") valid = false;
      return sha(bytes);
    },
    guard: { signal: null, check: () => valid ? platformOk(undefined) : platformError("unavailable", "invalidated") },
  });
  ok(!result.ok);
  equal(result.error.message, "invalidated");
  if (invalidation === "list") {
    equal(lists, 1);
    equal(reads, 0);
    equal(hashes, 0);
  } else if (invalidation === "read") {
    equal(reads, 1);
    equal(hashes, 0);
  } else {
    equal(hashes, 1);
  }
});

test("a handle reports status changes until the run finishes, and stopping it ends it once", async () => {
  const host = createMemoryPlatformServices({ files: FILES, capabilities: ALL_RUNS });
  const started = await host.run!.startGame(game);
  ok(started.ok);
  equal(started.value.snapshot.stateHash, null, "starting a run does not invent a runtime result");
  const manifest = started.value.snapshot.manifest;
  const seen: RunStatus["state"][] = [];
  const listener = started.value.onStatus((status) => seen.push(status.state));
  host.runs[0]!.report({ state: "stalled", stalledOn: "Boards/start.brd", tick: 3 });
  equal(started.value.status().stalledOn, "Boards/start.brd");
  host.runs[0]!.report({ state: "running", stalledOn: null, board: "Boards/start.brd", tick: 4, stateHash: "f98144eaae49f086" });
  started.value.stop();
  started.value.stop();
  host.runs[0]!.report({ state: "running", stateHash: "not-a-result-after-stop" });
  listener.dispose();
  deepEqual(seen, ["stalled", "running", "ended"]);
  equal(started.value.status().message, "The run was stopped.");
  ok(host.runs[0]!.stopped());
  const recorded: unknown = JSON.parse(JSON.stringify(started.value.snapshot));
  ok(typeof recorded === "object" && recorded !== null && "stateHash" in recorded);
  equal(recorded.stateHash, "f98144eaae49f086", "the exported snapshot retains the last live result after stop");
  equal(started.value.snapshot.manifest, manifest, "runtime observations do not alter saved-input identity");
});

for (const during of ["file", "manifest"] as const) {
  for (const marker of ["file", "case-aliased-directory"] as const) {
    test(`expected absence is rechecked when a ${marker} appears during ${during} hashing`, async () => {
      const host = createMemoryPlatformServices({ files: FILES });
      const path = "Generated/Pending";
      const launch: BoardLaunch = {
        kind: "board", main: "Main/game.gam", projectFolder: "", start: { board: "Boards/start.brd", x: 1, y: 1, layer: 1 }, party: ["Chrs/hero.tem"],
        expectedFiles: [{ path, sha256: null, readLimit: null }],
      };
      let hashes = 0;
      const finalHash = Object.keys(FILES).length + 1;
      const result = await prepareRun(host.fs, launch, {
        projectId: "memory-project", runner: "test", startUnit: () => "tile", guard: null,
        sha256: async (bytes) => {
          hashes += 1;
          if (hashes === (during === "file" ? 1 : finalHash)) {
            if (marker === "file") {
              ok((await host.fs.createFolder("Generated")).ok);
              ok((await host.fs.write(path, text("pending"))).ok);
            } else {
              ok((await host.fs.createFolder("generated")).ok);
              ok((await host.fs.createFolder("generated/pending")).ok);
            }
          }
          return sha(bytes);
        },
      });
      equal(hashes, finalHash);
      ok(!result.ok);
      equal(result.error.message, `${path} changed after the scene build. Save the scene and try Play again.`);
    });
  }
}
