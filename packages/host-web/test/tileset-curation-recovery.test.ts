import { deepEqual, equal, ok } from "node:assert/strict";
import { after, before, test, type TestContext } from "node:test";
import { setImmediate as yieldTurn } from "node:timers/promises";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { newProjectMainFile, readTileset, tilesetDetail, writeMainFile, writeTileset } from "@tk-reawakened/editor-model/testing";
import { createDocumentWorkspace, createTilesetCurationSession, STARTER_DEFINITIONS, type CheckpointGroup } from "@tk-reawakened/editor-model";
import { platformError } from "@tk-reawakened/platform-services";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { declaredProjectOwnerForPath } from "../src/project-owner-resolver.ts";
import type { WebProject } from "../src/index.ts";
import type * as Host from "../src/workbench.ts";
import type { act as preactAct } from "preact/test-utils";
import type { createBrowserSession as makeBrowserSession, SourceVisit } from "@tk-reawakened/editor-ui";

let createWorkbench: typeof Host.createWorkbench;
let act: typeof preactAct;
let createBrowserSession: typeof makeBrowserSession;
type WorkbenchViewMount = NonNullable<NonNullable<Parameters<typeof createWorkbench>[2]>["mountDocumentView"]>;
type OpenSourceVisit = NonNullable<Parameters<WorkbenchViewMount>[4]>;

before(async () => {
  // The host and shared editor modules need a DOM installed before they are evaluated.
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  ({ createBrowserSession } = await import("@tk-reawakened/editor-ui"));
  ({ createWorkbench } = await import("../src/workbench.ts"));
});
after(() => GlobalRegistrator.unregister());

const owner = { mainPath: "World/Main/Original.gam", projectFolder: "World" };
const otherOwner = { mainPath: "Other/Main/Active.gam", projectFolder: "Other" };
const path = "World/Tiles/Original.tst";
const secondPath = "World/Tiles/Z-other.tst";
const primaryBoardPath = "World/Boards/Primary.brd";
// Game settings don't need a drawer, but creators can open the tileset browser explicitly.
const primaryDocumentPath = owner.mainPath;
const splitDocumentPath = otherOwner.mainPath;
const otherTilesetPath = "Other/Tiles/Active.tst";
const projectId = "memory-project";

function sheet(values: readonly number[]): Uint8Array {
  const encoded = writeTileset({ version: 20, detail: tilesetDetail(6)!, residue: Uint8Array.of(9), tiles: values.map((value) => ({ pixels: new Uint8Array(256).fill(value) })) });
  ok(encoded.ok);
  return encoded.value;
}

async function until<T>(check: () => T | null | false, description: string): Promise<T> {
  // A CI shard runs test files concurrently and with coverage; a review that opens after the
  // first render can take well over 1000 turns. Keep the wait bounded so a real hang still fails.
  for (let attempt = 0; attempt < 10_000; attempt += 1) {
    const result = check();
    if (result !== false && result !== null) return result;
    await act(async () => { await yieldTurn(); });
  }
  throw new Error(`Missing ${description}: ${document.body.textContent}`);
}

function button(root: ParentNode, label: string): HTMLButtonElement | null {
  return [...root.querySelectorAll("button")].find((element) => element.textContent?.trim() === label) ?? null;
}

async function click(root: ParentNode, label: string): Promise<void> {
  const control = await until(() => button(root, label), label);
  equal(control.disabled, false, control.title);
  await act(() => { control.click(); });
}

function fixture(
  t: TestContext,
  mountDocumentView?: WorkbenchViewMount,
  options: { readonly extraFiles?: Readonly<Record<string, Uint8Array>>; readonly separateGameSessions?: boolean; readonly browserHeader?: boolean } = {},
) {
  const main = writeMainFile({ ...newProjectMainFile(), projectPath: "" });
  ok(main.ok);
  const memory = createMemoryPlatformServices({ files: {
    [owner.mainPath]: main.value, [otherOwner.mainPath]: main.value,
    [path]: sheet([1, 2, 3]), [secondPath]: sheet([4, 5, 6]),
    ...options.extraFiles,
  } });
  let refuse: string | null = null;
  const services = { ...memory, fs: { ...memory.fs, async writeProject(id: string, destination: string, bytes: Uint8Array) {
    if (destination === refuse) {
      refuse = null;
      return platformError("io-error", "Write interrupted before changing the file.");
    }
    return memory.fs.writeProject(id, destination, bytes);
  } } };
  const workspace = createDocumentWorkspace({ projectId, services });
  const gameASession = createBrowserSession();
  const gameBSession = options.separateGameSessions === true ? createBrowserSession() : gameASession;
  const browserSessions = new Map([[owner.mainPath, gameASession], [otherOwner.mainPath, gameBSession]]);
  const browserSession = gameBSession;
  let current = true;
  const project: WebProject = {
    services, project: { id: projectId, name: "Recovery test" }, sessionCopy: false, workspace,
    isCurrent: () => current, browserSession, browserSessionForGame: (mainPath) => mainPath === null ? browserSession : browserSessions.get(mainPath) ?? browserSession, codeEditor: null,
    setRunPresenter: () => {}, deactivate: () => { current = false; workspace.dispose(); },
  };
  const el = document.createElement("div");
  document.body.append(el);
  const workbench = createWorkbench(project, el, {
    main: otherOwner.mainPath, projectLayout: { projectFolder: otherOwner.projectFolder },
    ...(mountDocumentView === undefined ? {} : { mountDocumentView }),
    ...(options.browserHeader === true ? { menuIconUrl: "test-menu-icon.svg" } : {}),
  });
  const port = createTilesetCurationSession({
    fs: services.fs, projectId, workspace, owner, resolveOwner: (file) => declaredProjectOwnerForPath(project, file),
    isCurrent: project.isCurrent, externalDocuments: () => [],
  });
  t.after(() => { workbench.dispose(); project.deactivate(); el.remove(); });
  return {
    memory, workspace, el, workbench, port, browserSessions,
    async reorder(file: string, fail = false) {
      ok((await port.dispatch({ action: "open", path: file })).ok);
      ok((await port.dispatch({ action: "operate", operation: { kind: "move", position: 2 } })).ok);
      const proposal = await port.dispatch({ action: "review" });
      ok(proposal.ok && proposal.value.review !== null, proposal.ok ? "no proposal" : proposal.error.message);
      if (fail) refuse = file;
      const result = await port.dispatch({ action: "confirm", reviewId: proposal.value.review.id, acknowledgeIndices: true, acknowledgeFootprint: true, acknowledgeNonAtomic: true });
      ok(result.ok, result.ok ? "" : result.error.message);
      equal(result.value.published, !fail, result.value.message ?? "");
      const match = result.value.recovery.find((group) => group.files.some((entry) => entry.path === file));
      ok(match);
      ok((await port.dispatch({ action: "cancel" })).ok);
      return match.id;
    },
    order(file: string) {
      const parsed = readTileset(memory.bytesOf(file)!);
      ok(parsed.ok);
      return parsed.value.tiles.map((tile) => tile.pixels[0]);
    },
    async recovery() {
      const menu = el.querySelector<HTMLButtonElement>('button[aria-label="Application menu"]');
      ok(menu);
      await act(() => { menu.click(); });
      const file = [...el.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((item) => item.textContent?.trim().startsWith("File"));
      ok(file);
      await act(() => { file.click(); });
      const entry = await until(() => [...el.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((item) => item.textContent?.includes("Project Recovery")) ?? null, "Project Recovery command");
      await act(() => { entry.click(); });
      return until(() => document.querySelector<HTMLDialogElement>('dialog[aria-label="Project recovery"][open]'), "Project Recovery dialog");
    },
    async proposal(heading: string) {
      const dialog = await until(() => el.querySelector<HTMLDialogElement>('dialog[aria-label="Tileset recovery review"][open]'), "shared curator");
      const review = await until(() => {
        const section = dialog.querySelector<HTMLElement>('[aria-label="Review changes"]');
        return section?.querySelector("h2")?.textContent === heading ? section : null;
      }, heading);
      return { dialog, review };
    },
    async confirm(review: HTMLElement) {
      for (const checkbox of review.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) {
        await act(() => { checkbox.checked = true; checkbox.dispatchEvent(new Event("change", { bubbles: true })); });
      }
      await click(review, "Confirm this review");
    },
    async linked(source: string): Promise<CheckpointGroup> {
      const results = await workspace.checkpoints.list();
      ok(results.ok);
      const result = results.value.find((entry): entry is CheckpointGroup => "files" in entry && entry.restores === source);
      ok(result);
      equal(result.schema, 4);
      deepEqual(result.curationOwner, owner);
      return result;
    },
  };
}

test("browser brush state follows the focused split game's owner, not the primary board's owner", async (t) => {
  const startBoard = STARTER_DEFINITIONS.find((definition) => definition.id === "start-board");
  ok(startBoard?.contribute);
  const boardFile = startBoard.contribute().files.find((file) => file.path === "Boards/start.brd");
  ok(boardFile);
  const f = fixture(t, undefined, {
    separateGameSessions: true,
    browserHeader: true,
    extraFiles: {
      [primaryBoardPath]: boardFile.bytes,
      [otherTilesetPath]: sheet([7, 8, 9]),
    },
  });
  const gameASession = f.browserSessions.get(owner.mainPath);
  const gameBSession = f.browserSessions.get(otherOwner.mainPath);
  ok(gameASession !== undefined && gameBSession !== undefined && gameASession !== gameBSession);

  await f.workbench.openPath(primaryDocumentPath);
  await f.workbench.openPath(splitDocumentPath);
  await f.workbench.openPath(primaryBoardPath);
  equal(f.workbench.activeDocument()?.identity.path, primaryBoardPath);
  equal(f.workbench.splitDocument(), null, "the fixture starts without a split document");

  const splitButton = await until(() => {
    const button = f.el.querySelector<HTMLButtonElement>(".tkr-split-commands button[aria-label='Split editor']");
    return button !== null && !button.disabled ? button : null;
  }, "enabled Split editor button");
  await act(() => { splitButton.click(); });
  await until(() => f.workbench.splitDocument(), "split editor document");
  const splitSelect = await until(() =>
    [...f.el.querySelectorAll("label")].find((label) => label.textContent?.includes("Document in second pane"))?.querySelector<HTMLSelectElement>("select") ?? null,
  "second-pane document selector");
  const splitTab = f.workbench.tabs.getSnapshot().tabs.find((tab) => tab.path === splitDocumentPath);
  ok(splitTab);
  await act(() => {
    splitSelect.value = splitTab.key;
    splitSelect.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const splitSlot = await until(() => f.el.querySelector<HTMLElement>(".tkr-editor-slot-split"), "split editor slot");
  await act(() => {
    splitSlot.focus();
    splitSlot.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  });
  equal(f.workbench.splitDocument()?.identity.path, splitDocumentPath);
  equal(f.workbench.activeDocument()?.identity.path, splitDocumentPath);
  equal(splitSlot.getAttribute("data-active-editor-pane"), "true");
  const savedLayout = f.workbench.layout.save();
  equal(f.el.querySelector("#tkr-panel-tileset"), null, "settings leave room for the editor by default");
  deepEqual(f.workbench.layout.save(), savedLayout, "focus alone never changes the saved layout");

  const tilesetPanel = await until(() => {
    f.workbench.layout.show("tileset");
    return f.el.querySelector<HTMLElement>("#tkr-panel-tileset");
  }, "explicit Tileset panel");
  async function activeBrowser(): Promise<HTMLElement> {
    return until(() => tilesetPanel.querySelector<HTMLElement>(".tkr-tileset-browser"), "active Tileset browser");
  }
  async function selectSource(sourcePath: string, fileName: string): Promise<void> {
    const browser = await activeBrowser();
    const source = await until(() => [...browser.querySelectorAll<HTMLSelectElement>("select")].find((select) =>
      [...select.options].some((option) => option.value === sourcePath),
    ) ?? null, `${fileName} source selector`);
    await act(() => {
      source.value = sourcePath;
      source.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await until(() => [...browser.querySelectorAll<HTMLElement>("[data-browser-reference]")].find((row) =>
      row.textContent?.includes(fileName) && row.textContent?.includes("tile 1"),
    ) ?? null, `${fileName} tile`);
  }

  await selectSource(otherTilesetPath, "Active");
  const splitBrowser = await activeBrowser();
  await until(() => gameBSession.getSnapshot().path === otherTilesetPath, "split game's browser source");
  const splitBrush = await until(() => [...splitBrowser.querySelectorAll<HTMLElement>("[data-browser-reference]")].find((row) =>
    row.textContent?.includes("Active") && row.textContent?.includes("tile 1"),
  )?.querySelector<HTMLButtonElement>(".tkr-tileset-browser-select-brush") ?? null, "split game's brush action");
  await act(() => { splitBrush.click(); });
  await until(() => gameBSession.getSnapshot().selection?.path === otherTilesetPath, "split game's brush selection");
  equal(gameASession.getSnapshot().selection, null, "the primary game's brush is untouched");

  await f.workbench.openPath(primaryDocumentPath);

  equal(f.workbench.activeDocument()?.identity.path, primaryDocumentPath);
  await selectSource(path, "Original");
  const primaryBrowser = await activeBrowser();
  await until(() => gameASession.getSnapshot().path === path, "primary game's browser source");
  const primaryBrush = await until(() => [...primaryBrowser.querySelectorAll<HTMLElement>("[data-browser-reference]")].find((row) =>
    row.textContent?.includes("Original") && row.textContent?.includes("tile 1"),
  )?.querySelector<HTMLButtonElement>(".tkr-tileset-browser-select-brush") ?? null, "primary game's brush action");
  await act(() => { primaryBrush.click(); });
  await until(() => gameASession.getSnapshot().selection?.path === path, "primary game's brush selection");
  equal(gameBSession.getSnapshot().selection?.path, otherTilesetPath, "the split game's brush remains unchanged");
});

test("the Program inspector adapter follows the contextual default and preserves explicit visibility", async (t) => {
  let drawer: { isOpen(): boolean; show(): void; hide(): void; subscribe(listener: () => void): () => void } | null = null;
  const mountView: WorkbenchViewMount = (_project, document, _element, _layout, _openSource, navigation) => {
    if (document.kind === "program") drawer = navigation?.inspectorDrawer ?? null;
    return { dispose() {}, hide() {}, show() {} };
  };
  const programPath = "World/Prg/hello.prg";
  const f = fixture(t, mountView, { extraFiles: { [programPath]: new TextEncoder().encode("wait()\r\n") } });
  await f.workbench.openPath(programPath);
  const programDrawer = await until(() => drawer, "Program inspector adapter");
  equal(programDrawer.isOpen(), true, "a fresh Program follows the shell's open drawer default");
  const visibility: boolean[] = [];
  const unsubscribe = programDrawer.subscribe(() => visibility.push(programDrawer.isOpen()));
  programDrawer.hide();
  equal(programDrawer.isOpen(), false, "an explicit hidden choice overrides the Program default");
  equal(visibility.at(-1), false, "the Program observes the hidden layout update");
  programDrawer.show();
  equal(programDrawer.isOpen(), true, "an explicit visible choice is reflected by the adapter");
  equal(visibility.at(-1), true, "the Program observes the visible layout update");
  unsubscribe();
});

test("the host forwards artwork placement context to the opened tileset view", async (t) => {
  let originOpen: OpenSourceVisit | null = null;
  const forwarded: Array<{ readonly tile: number; readonly context: SourceVisit["context"] }> = [];
  const mountView: WorkbenchViewMount = (_project, document, _element, _layout, openSource) => {
    if (document.identity.path === path) {
      ok(openSource);
      originOpen = openSource;
    }
    return {
      dispose() {},
      hide() {},
      show() {},
      ...(document.identity.path === secondPath ? {
        revealTile(tile, context) { forwarded.push({ tile, context }); },
      } : {}),
    };
  };
  const f = fixture(t, mountView);
  await act(async () => { await f.workbench.openPath(path); });
  const open = await until(() => originOpen, "origin artwork visit handler");
  const context: NonNullable<SourceVisit["context"]> = {
    boardPath: "World/Boards/start.brd",
    layer: 1,
    tileLabel: "village.tst tile 3",
    focus: { x: 2, y: 2 },
    selection: { x0: 0, y0: 0, x1: 2, y1: 2 },
    knownPlacements: { count: 0, entries: [] },
    neighbours: [],
  };
  equal(await open({ path: secondPath, tile: 3, context }), null);
  deepEqual(forwarded, [{ tile: 3, context }]);
});

test("browser Project Recovery opens fresh remaining and inverse reviews for the recorded game, with no generic replay", async (t) => {
  const f = fixture(t);
  const completed = await f.reorder(secondPath);
  const interrupted = await f.reorder(path, true);
  const recovery = await f.recovery();
  const article = (id: string) => recovery.querySelector<HTMLElement>(`article[aria-label="Recovery ${id}"]`);
  const pending = await until(() => article(interrupted), "pending schema-4 checkpoint");
  equal(button(pending, "Retry remaining"), null);
  equal(button(pending, "Restore group"), null);
  await click(pending, "Review remaining");
  const remaining = await f.proposal("Review remaining changes");
  deepEqual(f.order(path), [1, 2, 3], "remaining is reviewed before any write");
  await f.confirm(remaining.review);
  await until(() => remaining.dialog.textContent?.includes("Curation saved.") ?? false, "receipted remaining write");
  deepEqual(f.order(path), [2, 1, 3]);
  const remainingGroup = await f.linked(interrupted);
  equal(remainingGroup.curationPurpose, "remaining");
  deepEqual(remainingGroup.files.map(({ path, status }) => [path, status]), [[path, "written"]]);
  await click(remaining.dialog, "Cancel");
  await until(() => !remaining.dialog.isConnected, "return to project recovery");

  const done = await until(() => article(completed), "completed schema-4 checkpoint");
  await until(() => button(done, "Review restore")?.disabled === false, "refreshed recovery actions");
  await click(done, "Review restore");
  const inverse = await f.proposal("Review inverse restore");
  deepEqual(f.order(secondPath), [5, 4, 6], "inverse awaits fresh consent");
  await f.confirm(inverse.review);
  await until(() => inverse.dialog.textContent?.includes("Curation saved.") ?? false, "receipted inverse write");
  deepEqual(f.order(secondPath), [4, 5, 6]);
  const inverseGroup = await f.linked(completed);
  equal(inverseGroup.curationPurpose, "inverse");
  deepEqual(inverseGroup.files.map(({ path, status }) => [path, status]), [[secondPath, "written"]]);
});

test("browser Project Recovery reviews only the chosen protected path from an older named checkpoint", async (t) => {
  const f = fixture(t);
  const checkpoint = await f.workspace.createNamedCheckpoint("Earlier artwork");
  const first = await f.reorder(path);
  const second = await f.reorder(secondPath);
  for (const id of [first, second]) ok((await f.workspace.checkpoints.deleteGroup(id)).ok);
  const recovery = await f.recovery();
  const group = await until(() => recovery.querySelector<HTMLElement>(`article[aria-label="Recovery ${checkpoint.id}"]`), "named checkpoint");
  await click(group, "Restore group");
  const select = await until(() => group.querySelector<HTMLSelectElement>("select"), "explicit protected-file selection");
  equal(button(group, "Review selected checkpoint file")?.disabled, true);
  await act(() => { select.value = secondPath; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await click(group, "Review selected checkpoint file");
  const { dialog, review } = await f.proposal("Review inverse restore");
  deepEqual([...review.querySelectorAll("article h3")].map((heading) => heading.textContent?.split(" · ")[0]), [secondPath]);
  deepEqual(f.order(path), [2, 1, 3]);
  deepEqual(f.order(secondPath), [5, 4, 6]);
  await f.confirm(review);
  await until(() => dialog.textContent?.includes("Curation saved.") ?? false, "reviewed named-checkpoint publication");
  deepEqual(f.order(path), [2, 1, 3], "the other protected path must stay untouched");
  deepEqual(f.order(secondPath), [4, 5, 6]);
  deepEqual((await f.linked(checkpoint.id)).files.map(({ path }) => path), [secondPath]);
});

test("browser workbench History stages the selected timeline entry for the original game, not the active game", async (t) => {
  const f = fixture(t);
  await f.workspace.history.keep(path, sheet([3, 2, 1]), "before-run");
  const [saved] = await f.workspace.history.documentTimeline(path);
  ok(saved);
  await f.reorder(path);
  await act(() => { f.workbench.layout.show("history"); });
  const history = await until(() => f.el.querySelector<HTMLElement>(".tkr-history"), "history panel");
  await click(history, "Project");
  const row = await until(() => [...history.querySelectorAll<HTMLButtonElement>('ol[aria-label="History entries"] button')].find((entry) => entry.textContent?.includes(`${path} · before a run`)) ?? null, "the older timeline version");
  await act(() => { row.click(); });
  await click(history, "Restore this version");
  await click(history, "Confirm restore");
  const { dialog, review } = await f.proposal("Review inverse restore");
  deepEqual(f.order(path), [2, 1, 3], "the selected version is not written merely by opening the curator");
  await f.confirm(review);
  await until(() => dialog.textContent?.includes("Curation saved.") ?? false, "reviewed timeline publication");
  deepEqual(f.order(path), [3, 2, 1]);
  deepEqual((await f.linked(saved.id)).files.map(({ path }) => path), [path]);
});
test("Escape cancels the registered recovery review and closing its owner revokes the receiving dialog", async (t) => {
  const f = fixture(t);
  const pendingId = await f.reorder(path, true);
  const recovery = await f.recovery();
  const pending = await until(() => recovery.querySelector<HTMLElement>(`article[aria-label="Recovery ${pendingId}"]`), "pending curation recovery");
  await click(pending, "Review remaining");
  const first = await f.proposal("Review remaining changes");
  const cancel = new Event("cancel", { cancelable: true });
  first.dialog.dispatchEvent(cancel);
  equal(cancel.defaultPrevented, true, "native cancellation is intercepted while the registered Cancel action runs");
  await until(() => !first.dialog.isConnected, "registered review cancellation");
  deepEqual(f.order(path), [1, 2, 3], "Escape must not publish the hidden proposal");

  const reopened = await until(() => recovery.querySelector<HTMLElement>(`article[aria-label="Recovery ${pendingId}"]`), "refreshed recovery group");
  await click(reopened, "Review remaining");
  const second = await f.proposal("Review remaining changes");
  recovery.close();
  await until(() => !second.dialog.isConnected, "receiving review disposal with its recovery owner");
  ok(!document.querySelector('dialog[aria-label="Project recovery"][open]'));
  deepEqual(f.order(path), [1, 2, 3], "closing the receiving view must not leave publication authority behind");
});


test("a different game that inherits a protected path cannot open its historical review", async (t) => {
  const f = fixture(t);
  const checkpoint = await f.workspace.createNamedCheckpoint("Original owner");
  await f.reorder(path);
  const mainBytes = f.memory.bytesOf(owner.mainPath)!;
  ok((await f.memory.fs.deleteProject(projectId, owner.mainPath)).ok);
  ok((await f.memory.fs.write("World/Main/Replacement.gam", mainBytes)).ok);
  const recovery = await f.recovery();
  const group = await until(() => recovery.querySelector<HTMLElement>(`article[aria-label="Recovery ${checkpoint.id}"]`), "older named checkpoint");
  await click(group, "Restore group");
  await until(() => recovery.textContent?.includes(`The original game ${owner.mainPath} no longer`) ?? false, "exact owner refusal");
  equal(f.el.querySelector('dialog[aria-label="Tileset recovery review"]'), null);
  deepEqual(f.order(path), [2, 1, 3]);
});
