// Workspace navigation (story 11.4): the file tree, the Game list, tabs, the layout, and visits. Each is exercised over
// the real workspace and the in-memory host, with the refusals and the host failures the story's acceptance names.
import { deepEqual, equal, ok, rejects } from "node:assert/strict";
import { test } from "node:test";
import { createEmptySpecialMove, writeSpecialMove } from "@tk-reawakened/core";
import { platformError } from "@tk-reawakened/platform-services";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import {
  createCommandRegistry,
  createDocumentWorkspace,
  createLayoutModel,
  createProjectTree,
  createTabs,
  createVisits,
  createWorkbenchCommands,
  DEFAULT_WORKBENCH_PANELS,
  listGame,
  projectLayoutForDocumentPath,
  referencePath,
} from "../src/index.ts";
import { exampleBoard, exampleCharacter, exampleMain } from "./fixtures.ts";

const FILES = {
  "Main/example.gam": exampleMain(9),
  "Boards/village.brd": exampleBoard(4),
  "Boards/caves/mine.brd": exampleBoard(4),
  "Chrs/hero.tem": exampleCharacter(),
  "Misc/readme.txt": new Uint8Array([2]),
} as const;

function setup(capabilities?: readonly ("folderWrite" | "fileWatch" | "openExternal")[]) {
  const host = createMemoryPlatformServices({ files: FILES, ...(capabilities === undefined ? {} : { capabilities }) });
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: host });
  const tree = createProjectTree({ services: host, workspace });
  return { host, workspace, tree };
}

const paths = (tree: ReturnType<typeof setup>["tree"]): string[] => tree.getSnapshot().rows.map((row) => `${"  ".repeat(row.depth)}${row.name}${row.kind === "directory" ? "/" : ""}`);

test("the tree lists the project folders first, in ASCII-folded order, and expands and collapses folders", async () => {
  const { tree } = setup();
  await tree.refresh();
  deepEqual(paths(tree), ["Boards/", "Chrs/", "Main/", "Misc/"]);
  await tree.toggle("Boards");
  deepEqual(paths(tree), ["Boards/", "  caves/", "  village.brd", "Chrs/", "Main/", "Misc/"]);
  await tree.toggle("Boards/caves");
  equal(tree.getSnapshot().rows.some((row) => row.path === "Boards/caves/mine.brd" && row.depth === 2), true);
  tree.collapseAll();
  deepEqual(paths(tree), ["Boards/", "Chrs/", "Main/", "Misc/"]);
  await tree.toggle("Boards");
  await tree.toggle("Boards");
  deepEqual(paths(tree), ["Boards/", "Chrs/", "Main/", "Misc/"]);
});

test("a file's route says what opening it does: an editor, the OS, or an explanation", async () => {
  const withShell = setup(["folderWrite", "openExternal"]);
  await withShell.tree.refresh();
  await withShell.tree.toggle("Boards");
  await withShell.tree.toggle("Misc");
  const row = (path: string) => withShell.tree.getSnapshot().rows.find((entry) => entry.path === path);
  deepEqual([row("Boards/village.brd")?.route, row("Boards/village.brd")?.documentKind], ["document", "board"]);
  deepEqual([row("Misc/readme.txt")?.route, row("Misc/readme.txt")?.documentKind], ["external", null]);
  const without = setup(["folderWrite"]);
  await without.tree.refresh();
  await without.tree.toggle("Misc");
  equal(without.tree.getSnapshot().rows.find((entry) => entry.path === "Misc/readme.txt")?.route, "unavailable");
});

test("a sound's route opens the read-only audio player without opening a document", async () => {
  const host = createMemoryPlatformServices({ files: { "Media/theme.mid": new Uint8Array([77, 84, 104, 100]) } });
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: host });
  const tree = createProjectTree({ services: host, workspace });
  await tree.refresh();
  await tree.toggle("Media");
  const sound = tree.getSnapshot().rows.find((entry) => entry.path === "Media/theme.mid");
  deepEqual([sound?.route, sound?.documentKind], ["audio", null]);
  const opened = await tree.open("Media/theme.mid");
  deepEqual(opened, { ok: true, via: "audio", path: "Media/theme.mid" });
  equal(workspace.documents().length, 0, "the read-only player holds no document");
});

test("a SoundFont's route opens the same read-only player, so the bank can be tested there (T-80)", async () => {
  const host = createMemoryPlatformServices({ files: { "Media/bank.sf2": new Uint8Array([82, 73, 70, 70]) } });
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: host });
  const tree = createProjectTree({ services: host, workspace });
  await tree.refresh();
  await tree.toggle("Media");
  const bank = tree.getSnapshot().rows.find((entry) => entry.path === "Media/bank.sf2");
  deepEqual([bank?.route, bank?.documentKind], ["audio", null]);
  deepEqual(await tree.open("Media/bank.sf2"), { ok: true, via: "audio", path: "Media/bank.sf2" });
  equal(workspace.documents().length, 0, "testing a bank holds no document");
});

test("opening a Toolkit file opens its document; any other file goes to the OS only where the host can", async () => {
  const { host, tree, workspace } = setup(["folderWrite", "openExternal"]);
  await tree.refresh();
  const board = await tree.open("Boards/village.brd");
  ok(board.ok && board.via === "document");
  equal(board.document.kind, "board");
  equal(workspace.documents().length, 1);
  const external = await tree.open("Misc/readme.txt");
  ok(external.ok && external.via === "external");
  deepEqual(host.openedExternally, ["Misc/readme.txt"]);
  const vanished = await tree.open("Misc/gone.txt");
  ok(!vanished.ok);
  ok(tree.getSnapshot().message?.includes("could not be opened in another application"));

  const plain = setup(["folderWrite"]);
  const refused = await plain.tree.open("Misc/readme.txt");
  ok(!refused.ok && refused.error.kind === "unavailable");
  ok(plain.tree.getSnapshot().message?.includes("this host cannot open it in another application"));
  deepEqual(plain.host.openedExternally, []);
  const corrupt = createMemoryPlatformServices({ files: { "Boards/bad.brd": new Uint8Array([1, 2, 3]) } });
  const badTree = createProjectTree({ services: corrupt, workspace: createDocumentWorkspace({ projectId: "memory-project", services: corrupt }) });
  const bad = await badTree.open("Boards/bad.brd");
  ok(!bad.ok);
  ok(badTree.getSnapshot().message?.includes("Boards/bad.brd"));
});

test("a document reached from the tree and from the Game list is one model, and the tree marks it open", async () => {
  const { host, tree, workspace } = setup();
  await tree.refresh();
  await tree.toggle("Boards");
  await tree.toggle("Chrs");
  const game = await listGame(host.fs, { projectFolder: "" });
  deepEqual(game.groups.map((group) => group.label), ["Boards", "Characters", "Animations"], "Misc is the animations folder, so its readme is listed there, as not openable");
  equal(game.groups[2]!.files[0]?.openable, false);
  const boards = game.groups[0]!;
  deepEqual(boards.files.map((file) => [file.path, file.openable]), [["Boards/caves/mine.brd", true], ["Boards/village.brd", true]]);
  const characters = game.groups[1]!;
  deepEqual(characters.files.map((file) => [file.path, file.openable]), [["Chrs/hero.tem", true]], "registered character files are openable from the Game list");
  const viaFiles = await tree.open("Boards/village.brd");
  const viaGame = await tree.open(boards.files[1]!.path);
  ok(viaFiles.ok && viaGame.ok && viaFiles.via === "document" && viaGame.via === "document");
  equal(viaFiles.document, viaGame.document, "one board document from two routes");
  const spriteViaTree = await tree.open("Chrs/hero.tem");
  const spriteViaGame = await tree.open(characters.files[0]!.path);
  ok(spriteViaTree.ok && spriteViaGame.ok && spriteViaTree.via === "document" && spriteViaGame.via === "document");
  equal(spriteViaTree.document.kind, "character");
  equal(spriteViaTree.document.identity.projectId, "memory-project");
  equal(spriteViaTree.document.identity.path, "Chrs/hero.tem");
  equal(spriteViaTree.document, spriteViaGame.document, "the tree and Game list share one character model identity");
  equal(workspace.documents().length, 2, "one board model and one character model are open");
  equal(tree.getSnapshot().rows.find((row) => row.path === "Boards/village.brd")?.open, true);
  equal(tree.getSnapshot().rows.find((row) => row.path === "Chrs/hero.tem")?.open, true);
});

test("rename and delete refuse while a document under the path is open, and delete asks first", async () => {
  const { host, tree, workspace } = setup();
  await tree.refresh();
  await tree.toggle("Boards");
  const opened = await tree.open("Boards/village.brd");
  ok(opened.ok && opened.via === "document");

  const renameOpen = await tree.rename("Boards/village.brd", "town.brd");
  ok(!renameOpen.ok && renameOpen.reason === "refused");
  const renameFolder = await tree.rename("Boards", "Maps");
  ok(!renameFolder.ok && renameFolder.reason === "refused", "a folder holding an open document is refused too");
  equal(host.bytesOf("Boards/village.brd") !== undefined, true);
  const deleteOpen = await tree.remove("Boards/village.brd");
  ok(!deleteOpen.ok && deleteOpen.reason === "refused");
  equal(host.questions.length, 0, "a refusal asks nothing");

  await workspace.close(opened.document);
  const renamed = await tree.rename("Boards/village.brd", "town.brd");
  ok(renamed.ok);
  equal(host.bytesOf("Boards/village.brd"), undefined);
  ok(host.bytesOf("Boards/town.brd") !== undefined);
  ok(tree.getSnapshot().rows.some((row) => row.path === "Boards/town.brd"));

  const cancelled = await tree.remove("Boards/town.brd");
  ok(!cancelled.ok && cancelled.reason === "cancelled", "no answer is queued, so the question is dismissed");
  ok(host.bytesOf("Boards/town.brd") !== undefined);
  host.answerQuestions("delete");
  ok((await tree.remove("Boards/town.brd")).ok);
  equal(host.bytesOf("Boards/town.brd"), undefined);
  host.answerQuestions("delete");
  ok((await tree.remove("Boards/caves")).ok);
  equal(host.bytesOf("Boards/caves/mine.brd"), undefined);
  ok(host.questions.at(-1)?.message.includes("and everything in it"));
});

test("a rename refuses a bad name or a taken name (compared without A-Z case) and a failed host call is reported", async () => {
  const { host, tree } = setup();
  await tree.refresh();
  await tree.toggle("Boards");
  for (const name of ["", "..", "a/b.brd", "x\u0000.brd"]) {
    const result = await tree.rename("Boards/village.brd", name);
    ok(!result.ok && result.reason === "refused", JSON.stringify(name));
  }
  const taken = await tree.rename("Boards/village.brd", "CAVES");
  ok(!taken.ok && taken.reason === "refused" && taken.message.includes("already exists"));
  const sameSpelling = await tree.rename("Boards/village.brd", "Village.brd");
  ok(sameSpelling.ok, "changing only the case of its own name is allowed");
  const failing = { ...host, fs: { ...host.fs, rename: () => Promise.resolve(platformError("permission-denied", "the folder is read-only")) } };
  const stuck = createProjectTree({ services: failing, workspace: createDocumentWorkspace({ projectId: "memory-project", services: host }) });
  await stuck.refresh();
  const refused = await stuck.rename("Misc/readme.txt", "notes.txt");
  ok(!refused.ok && refused.reason === "failed" && refused.message.includes("the folder is read-only"));
  equal(stuck.getSnapshot().message, refused.message);
});

test("a folder the host cannot list is named in the snapshot, not shown as quietly empty", async () => {
  const host = createMemoryPlatformServices({ files: FILES });
  const fs = { ...host.fs, list: (path: string) => (path === "Misc" ? Promise.resolve(platformError("permission-denied", "no access")) : host.fs.list(path)) };
  const tree = createProjectTree({ services: { ...host, fs }, workspace: createDocumentWorkspace({ projectId: "memory-project", services: host }) });
  await tree.refresh();
  await tree.toggle("Misc");
  deepEqual(tree.getSnapshot().failures.map((failure) => failure.path), ["Misc"]);
});

test("tabs hold one tab per document, wrap with next and previous, reorder, and ask before closing unsaved work", async () => {
  const { host, tree, workspace } = setup();
  const tabs = createTabs(workspace);
  await tree.refresh();
  const a = await tree.open("Boards/village.brd");
  const b = await tree.open("Boards/caves/mine.brd");
  ok(a.ok && a.via === "document" && b.ok && b.via === "document");
  tabs.open(a.document);
  tabs.open(b.document);
  tabs.open(a.document);
  deepEqual(tabs.getSnapshot().tabs.map((tab) => tab.path), ["Boards/village.brd", "Boards/caves/mine.brd"], "the same document opened twice is one tab");
  equal(tabs.getSnapshot().active, a.document.identity.key);
  tabs.next();
  equal(tabs.getSnapshot().active, b.document.identity.key);
  tabs.next();
  equal(tabs.getSnapshot().active, a.document.identity.key, "next wraps round");
  tabs.previous();
  equal(tabs.getSnapshot().active, b.document.identity.key);
  tabs.move(b.document.identity.key, 0);
  deepEqual(tabs.getSnapshot().tabs.map((tab) => tab.path), ["Boards/caves/mine.brd", "Boards/village.brd"]);

  ok(a.document.apply({ type: "set-tile", layer: 0, x: 0, y: 0, tile: "village.tst2" }).ok);
  equal(tabs.getSnapshot().tabs.find((tab) => tab.key === a.document.identity.key)?.dirty, true, "a tab shows its document's unsaved state");
  const kept = await tabs.close(a.document.identity.key);
  deepEqual(kept, { closed: false, reason: "cancelled" });
  equal(tabs.getSnapshot().tabs.length, 2, "a cancelled close keeps the tab and the work");
  host.answerQuestions("discard");
  deepEqual(await tabs.close(a.document.identity.key), { closed: true });
  deepEqual(tabs.getSnapshot().tabs.map((tab) => tab.path), ["Boards/caves/mine.brd"]);
  equal(tabs.getSnapshot().active, b.document.identity.key);
  equal(workspace.documents().length, 1, "the discarded document's model is gone");
  deepEqual(await tabs.close(b.document.identity.key), { closed: true });
  equal(tabs.getSnapshot().active, null);
  tabs.dispose();
});

test("a view tab sits beside document tabs, asks nothing on close and tells its view once", async () => {
  const { tree, workspace } = setup();
  const tabs = createTabs(workspace);
  await tree.refresh();
  const a = await tree.open("Boards/village.brd");
  ok(a.ok && a.via === "document");
  tabs.open(a.document);
  let closed = 0;
  tabs.openView({ key: "run:1", title: "Running game", kind: "run", close: () => { closed += 1; } });
  deepEqual(tabs.getSnapshot().tabs.map((tab) => [tab.path, tab.view ?? false]), [["Boards/village.brd", false], ["Running game", true]]);
  equal(tabs.getSnapshot().active, "run:1", "a view tab opens in front");
  tabs.openView({ key: "run:1", title: "Running game", kind: "run", close: () => { closed += 100; } });
  equal(tabs.getSnapshot().tabs.length, 2, "the same view key is one tab");
  tabs.previous();
  equal(tabs.getSnapshot().active, a.document.identity.key);
  deepEqual(await tabs.close("run:1"), { closed: true });
  equal(closed, 1, "closing the tab tells the first view once");
  equal(tabs.getSnapshot().active, a.document.identity.key);
  deepEqual(await tabs.close("run:1"), { closed: true }, "closing it again is a no-op");
  equal(closed, 1);
  tabs.openView({ key: "run:2", title: "Running game", kind: "run", close: () => { closed += 1; } });
  tabs.dispose();
  equal(closed, 2, "disposing the tabs closes the views they still show");
});

test("the layout shows, hides, resizes within limits, docks, and round-trips by identifiers only", () => {
  const layout = createLayoutModel([
    { id: "files", title: "Files", side: "left", visible: true, size: 240, minSize: 120, maxSize: 480 },
    { id: "game", title: "Game", side: "left", visible: false, size: 240, minSize: 120, maxSize: 480 },
    { id: "help", title: "Help", side: "bottom", visible: true, size: 160, minSize: 80, maxSize: 400 },
  ]);
  let changes = 0;
  layout.subscribe(() => { changes += 1; });
  layout.toggle("game");
  layout.hide("files");
  layout.hide("files");
  equal(changes, 2, "hiding a hidden panel is not a change");
  layout.resize("help", 1000);
  layout.resize("help", -1000);
  deepEqual(layout.getPanels().find((panel) => panel.id === "help")?.size, 80, "resize is clamped to the panel's limits");
  layout.move("help", "right");
  layout.resize("game", 33.9);
  const saved = layout.save();
  deepEqual(saved.panels.map((panel) => Object.keys(panel).sort()), saved.panels.map(() => ["id", "side", "size", "visible"]));
  const fresh = createLayoutModel([
    { id: "files", title: "Files", side: "left", visible: true, size: 240, minSize: 120, maxSize: 480 },
    { id: "game", title: "Game", side: "left", visible: false, size: 240, minSize: 120, maxSize: 480 },
    { id: "help", title: "Help", side: "bottom", visible: true, size: 160, minSize: 80, maxSize: 400 },
  ]);
  fresh.restore(JSON.parse(JSON.stringify(saved)));
  deepEqual(fresh.save(), saved);
  fresh.restore({ panels: [{ id: "gone", side: "left", visible: true, size: 10 }, { id: "files", side: "diagonal", visible: "yes", size: 99999 }, "x", null] });
  const files = fresh.getPanels().find((panel) => panel.id === "files");
  deepEqual([files?.side, files?.visible, files?.size], ["left", false, 480], "a panel this build does not have is ignored; bad values are clamped or ignored");
  fresh.restore("not a layout");
  equal(fresh.getPanels().length, 3);
});

test("a visit opens the linked document and returns to its origin; a closed origin reopens from its file and says so", async () => {
  const { host, tree, workspace } = setup();
  const visits = createVisits(workspace);
  await tree.refresh();
  const origin = await tree.open("Boards/village.brd");
  ok(origin.ok && origin.via === "document");

  const visited = await visits.visit(origin.document, "Boards/caves/mine.brd", "view:origin");
  ok(visited.ok);
  equal(visited.document.identity.path, "Boards/caves/mine.brd");
  deepEqual(visits.getSnapshot().stack, [{ originPath: "Boards/village.brd", targetPath: "Boards/caves/mine.brd", originViewKey: "view:origin" }]);
  const again = await visits.visit(origin.document, "boards/CAVES/mine.brd", "view:origin");
  ok(again.ok);
  equal(again.document, visited.document, "the same document by another spelling is the same model");
  equal(visits.getSnapshot().stack.length, 1, "the same link from the same view is one visit");
  const fromOtherView = await visits.visit(origin.document, "Boards/caves/mine.brd", "view:second");
  ok(fromOtherView.ok);
  equal(visits.getSnapshot().stack.length, 2, "the same link from another live view keeps a distinct return target");

  const otherViewBack = await visits.returnFromVisit();
  ok(otherViewBack.ok && !otherViewBack.reopened);
  equal(otherViewBack.originViewKey, "view:second");
  const back = await visits.returnFromVisit();
  ok(back.ok && !back.reopened);
  equal(back.document, origin.document);
  equal(back.originViewKey, "view:origin");
  equal(visits.getSnapshot().canReturn, false);
  deepEqual(await visits.returnFromVisit(), { ok: false, reason: "nothing-to-return-to", message: "There is no visit to return from." });

  await visits.visit(origin.document, "Boards/caves/mine.brd");
  await workspace.close(origin.document);
  const reopened = await visits.returnFromVisit();
  ok(reopened.ok && reopened.reopened);
  equal(reopened.document.identity.path, "Boards/village.brd");
  ok(reopened.message?.includes("opened again from its file"));

  await visits.visit(reopened.document, "Boards/caves/mine.brd");
  await workspace.close(reopened.document);
  await host.fs.delete("Boards/village.brd");
  const lost = await visits.returnFromVisit();
  ok(!lost.ok && lost.reason === "origin-lost");
  ok(lost.message.includes("Nothing was changed"));
  equal(host.bytesOf("Boards/village.brd"), undefined, "a return never recreates a deleted file");
  equal(visits.getSnapshot().canReturn, false);

  const missing = await visits.visit(reopened.document, "Boards/nowhere.brd");
  ok(!missing.ok);
  equal(visits.getSnapshot().stack.length, 0, "a visit that did not open is not recorded");
});

test("a refused return keeps the visit unless the host confirms that the origin is gone (#5167)", async () => {
  const { workspace } = setup();
  const visits = createVisits(workspace);
  visits.begin("Chrs/hero.tem", "Boards/village.brd");
  visits.begin("Boards/village.brd", "Boards/caves/mine.brd");
  const stack = visits.getSnapshot().stack;

  const refused = await visits.returnFromVisit(async () => ({ ok: false, message: "still saving", originMissing: false }));
  deepEqual(refused, { ok: false, reason: "origin-unavailable", message: "Boards/village.brd could not be returned to (still saving). Nothing was changed; you can try again." });
  const threw = await visits.returnFromVisit(async () => { throw new Error("busy"); });
  ok(!threw.ok && threw.reason === "origin-unavailable");
  deepEqual(visits.getSnapshot(), { stack, canReturn: true }, "the same return can be tried again");

  const gone = await visits.returnFromVisit(async () => ({ ok: false, message: "no such file", originMissing: true }));
  ok(!gone.ok && gone.reason === "origin-lost");
  deepEqual(visits.getSnapshot().stack, stack.slice(0, 1), "only the lost visit is used up");
});

test("overlapping asynchronous returns admit only one operation at a time", async () => {
  const { workspace } = setup();
  const originPath = "Boards/village.brd";
  const opened = await workspace.open(originPath);
  ok(opened.ok);
  await workspace.close(opened.document);

  type OpenResult = Awaited<ReturnType<typeof workspace.open>>;
  const pending: ((result: OpenResult) => void)[] = [];
  const delayedWorkspace = new Proxy(workspace, {
    get(target, property, receiver) {
      if (property !== "open") return Reflect.get(target, property, receiver);
      return (path: string): Promise<OpenResult> => path === originPath
        ? new Promise((resolve) => pending.push(resolve))
        : target.open(path);
    },
  });
  const visits = createVisits(delayedWorkspace);
  visits.begin("Chrs/hero.tem", originPath);
  visits.begin(originPath, "Boards/caves/mine.brd");

  const first = visits.returnFromVisit();
  equal(visits.getSnapshot().canReturn, false, "a return in progress is not available a second time");
  deepEqual(await visits.returnFromVisit(), {
    ok: false,
    reason: "nothing-to-return-to",
    message: "A linked-board return is already in progress.",
  });
  equal(pending.length, 1, "only the first return reopens the origin");

  const reopened = await workspace.open(originPath);
  ok(reopened.ok);
  pending[0]!(reopened);
  const outcome = await first;
  ok(outcome.ok);
  deepEqual(visits.getSnapshot().stack, [{ originPath: "Chrs/hero.tem", targetPath: originPath, originViewKey: null }]);
  equal(visits.getSnapshot().canReturn, true, "the older visit is available after the first return finishes");
  const older = await visits.returnFromVisit();
  ok(older.ok);
  equal(older.document.identity.path, "Chrs/hero.tem");
  equal(visits.getSnapshot().canReturn, false);
});

test("a file that is being opened is neither deleted nor renamed, whenever the open finishes (#5206)", async () => {
  const GAME = "Main/example.gam";
  /** The real workspace and tree, with reads held until `go`, and `during` run while the delete question is up. */
  const held = (during: (go: () => void) => Promise<void>) => {
    const { host } = setup();
    let go!: () => void;
    const gate = new Promise<void>((resolve) => { go = resolve; });
    let holding = false;
    let onList: (() => Promise<void>) | null = null;
    let broken = false;
    const fs = new Proxy(host.fs, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key);
        if (key === "readProject") return async (...args: Parameters<typeof target.readProject>) => { if (broken) { broken = false; throw new Error("the reader broke"); } if (holding) await gate; return await target.readProject(...args); };
        if (key === "list") return async (path: string) => { const run = onList; onList = null; await run?.(); return await target.list(path); };
        return typeof value === "function" ? value.bind(target) as unknown : value;
      },
    });
    const services = { ...host, fs, capabilities: host.capabilities, dialogs: { ...host.dialogs, ask: async () => { await during(go); return "delete"; } } } as typeof host;
    const workspace = createDocumentWorkspace({ projectId: "memory-project", services });
    return { host, workspace, tree: createProjectTree({ services, workspace }), hold: () => { holding = true; }, go: () => go(), breakNextRead: () => { broken = true; }, onNextList: (run: () => Promise<void>) => { onList = run; } };
  };
  const still = async (host: ReturnType<typeof setup>["host"]) => (await host.fs.stat(GAME)).ok;

  // The open starts first and is still reading.
  const reading = held(async () => undefined);
  reading.hold();
  const opening = reading.tree.open(GAME);
  await new Promise((resolve) => setImmediate(resolve)); // the path is resolved, then the read is held
  deepEqual(reading.workspace.opening(), [GAME]);
  for (const refused of [await reading.tree.remove(GAME), await reading.tree.remove("Main"), await reading.tree.rename(GAME, "moved.gam")]) {
    ok(!refused.ok && refused.reason === "refused" && refused.message.includes(`${GAME} is open.`));
  }
  reading.go();
  ok((await opening).ok);
  deepEqual(reading.workspace.opening(), []);
  ok(await still(reading.host));

  // The open starts, and finishes, while the person is asked.
  const asking: ReturnType<typeof held> = held(async () => { ok((await asking.tree.open(GAME)).ok); });
  const answered = await asking.tree.remove(GAME);
  ok(!answered.ok && answered.reason === "refused");
  ok(await still(asking.host), "the open document keeps its file");

  // The open starts, and finishes, while a rename reads the folder. This host can rename, so only the check refuses it.
  const renaming = held(async () => undefined);
  renaming.onNextList(async () => { ok((await renaming.tree.open(GAME)).ok); });
  const renamed = await renaming.tree.rename(GAME, "moved.gam");
  ok(!renamed.ok && renamed.reason === "refused" && renamed.message.includes(`${GAME} is open.`));
  ok(await still(renaming.host));

  // A read that fails leaves nothing open, so the file can go.
  const failing = held(async () => undefined);
  ok(!(await failing.tree.open("Main/missing.gam")).ok);
  deepEqual(failing.workspace.opening(), []);
  // So does a read that throws.
  failing.breakNextRead();
  await rejects(failing.tree.open(GAME), /the reader broke/);
  deepEqual(failing.workspace.opening(), []);
  ok((await failing.tree.remove(GAME)).ok);
});

test("a host-owned reopen stays single-flight until the editor appears", async () => {
  const { workspace } = setup();
  const originPath = "Boards/village.brd";
  const opened = await workspace.open(originPath);
  ok(opened.ok);
  await workspace.close(opened.document);

  const visits = createVisits(workspace);
  visits.begin("Chrs/hero.tem", originPath);
  visits.begin(originPath, "Boards/caves/mine.brd");
  type OpenerResult = Awaited<ReturnType<NonNullable<Parameters<typeof visits.returnFromVisit>[0]>>>;
  let finish: (result: OpenerResult) => void = () => { throw new Error("the host opener did not start"); };
  const pending = visits.returnFromVisit((path, current) => {
    equal(path, originPath);
    equal(current, null);
    return new Promise((resolve) => { finish = resolve; });
  });
  equal(visits.getSnapshot().canReturn, false);
  const overlapping = await visits.returnFromVisit();
  ok(!overlapping.ok);
  equal(overlapping.reason, "nothing-to-return-to");
  equal(visits.end(), null, "the host cannot consume a second visit while its editor open is pending");

  const reopened = await workspace.open(originPath);
  ok(reopened.ok);
  finish({ ok: true, document: reopened.document });
  const returned = await pending;
  ok(returned.ok && returned.reopened);
  equal(visits.getSnapshot().canReturn, true);
  deepEqual(visits.getSnapshot().stack, [{ originPath: "Chrs/hero.tem", targetPath: originPath, originViewKey: null }]);
});

test("a character's level-up program and special move open as their own documents and return to the character (#2609)", async () => {
  const moveBytes = writeSpecialMove(createEmptySpecialMove());
  ok(moveBytes.ok);
  const files = {
    "Game/Example/Chrs/ada.tem": exampleCharacter(),
    "Game/Example/Prg/levelup.prg": new TextEncoder().encode("// Level-up program\r\nend()\r\n"),
    "Game/Example/SpcMove/fireball.spc": moveBytes.value,
  };
  const host = createMemoryPlatformServices({ files });
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: host });
  const visits = createVisits(workspace);
  const origin = await workspace.open("Game/Example/Chrs/ada.tem");
  ok(origin.ok);
  const layout = projectLayoutForDocumentPath(origin.document.identity.path);
  const programPath = referencePath(layout, "programs", "levelup.prg");
  equal(programPath, "Game/Example/Prg/levelup.prg");

  const program = await visits.visit(origin.document, programPath, "view:character");
  ok(program.ok);
  equal(program.document.kind, "program");
  const move = await visits.visit(origin.document, referencePath(layout, "specialMoves", "fireball.spc"), "view:character");
  ok(move.ok);
  equal(move.document.kind, "special-move");
  deepEqual(visits.getSnapshot().stack.map(({ originPath, targetPath, originViewKey }) => ({ originPath, targetPath, originViewKey })), [
    { originPath: "Game/Example/Chrs/ada.tem", targetPath: "Game/Example/Prg/levelup.prg", originViewKey: "view:character" },
    { originPath: "Game/Example/Chrs/ada.tem", targetPath: "Game/Example/SpcMove/fireball.spc", originViewKey: "view:character" },
  ]);

  const back = await visits.returnFromVisit();
  ok(back.ok && !back.reopened);
  equal(back.document, origin.document, "return restores the character document, not a copy");
  equal(back.originViewKey, "view:character", "the host is told which character view to show again");
  equal(visits.getSnapshot().stack.length, 1, "the other visit is still in progress");
});

test("the command registry registers, filters, and executes workbench commands and openable project files", async () => {
  const { tree, workspace } = setup();
  await tree.refresh();
  const opened = await tree.open("Boards/village.brd");
  ok(opened.ok && opened.via === "document");
  const tabs = createTabs(workspace);
  tabs.open(opened.document);

  const layout = createLayoutModel(DEFAULT_WORKBENCH_PANELS);
  const openedPaths: string[] = [];
  let newBoardCalled = 0;
  let toggleTilesetCalled = 0;
  const registry = createCommandRegistry(
    createWorkbenchCommands({
      layout,
      tabs,
      workspace,
      onNewBoard: () => { newBoardCalled += 1; },
      onToggleTileset: () => { toggleTilesetCalled += 1; },
    }),
  );

  ok(registry.byCategory("File").some((cmd) => cmd.id === "file.newBoard"));
  ok(registry.byCategory("View").some((cmd) => cmd.id === "view.toggle.tileset"));
  equal(registry.execute("file.newBoard"), true);
  equal(newBoardCalled, 1);
  equal(registry.execute("view.toggle.tileset"), true);
  equal(toggleTilesetCalled, 1);
  equal(layout.getPanels().find((panel) => panel.id === "tileset")!.visible, false, "the host owns context-aware drawer visibility");

  const unregister = registry.register({
    id: "help.custom",
    category: "Help",
    label: "Custom Diagnostic Action",
    shortcut: "Alt+D",
    run: () => {},
  });
  ok(registry.byCategory("Help").some((cmd) => cmd.id === "help.custom"));

  const files = [
    { path: "Boards/village.brd", groupLabel: "Boards", openable: true },
    { path: "Misc/readme.txt", groupLabel: "Animations", openable: false },
  ];
  const fileMatches = registry.filter("village", files, (path) => { openedPaths.push(path); });
  equal(fileMatches.length, 1);
  equal(fileMatches[0]?.id, "open:Boards/village.brd");
  await fileMatches[0]!.run();
  deepEqual(openedPaths, ["Boards/village.brd"]);

  const commandOnlyMatches = registry.filter("> village", files, (path) => { openedPaths.push(path); });
  equal(commandOnlyMatches.length, 0, "prefixing with > filters commands only and excludes project files");

  unregister();
  equal(registry.byCategory("Help").some((cmd) => cmd.id === "help.custom"), false);
  tabs.dispose();
});
