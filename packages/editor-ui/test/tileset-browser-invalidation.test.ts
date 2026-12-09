// #4494: a brush whose saved slot the curator removed must be invalidated on refresh, while placed cells and a
// surviving tile's refreshed metadata stay intact. The shrink goes through the real curation session (delete the last
// slot, review, confirm); the browser then re-reads the shrunk set exactly as it does after a curation publish.
import { after, before, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { createElement, render } from "preact";
import {
  boardTileAt,
  buildNewBoard,
  createBoardDocument,
  createDocumentIdentity,
  createDocumentWorkspace,
  createTilesetCurationSession,
  type BoardDocument,
  type TilesetCurationPort,
} from "@tk-reawakened/editor-model";
import { createMemoryPlatformServices, type MemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { readTileset, tilesetDetail, writeTileset } from "@tk-reawakened/core";
import { exampleMain } from "./fixtures.ts";
import { createBrowserSession, type BrowserSession } from "../dist/brush.js";
import { TilesetBrowser } from "../dist/tileset-browser.js";
import type { ViewHandle } from "../src/mount.ts";

const MAIN = "Main/example.gam";
const A = "Tiles/a.tst";
const B = "Tiles/b.tst";
const BOARD = "Boards/map.brd";
const PROJECT = "memory-project";
const A_TILES = ["a.tst1", "a.tst2", "a.tst3"] as const;

let act: (callback: () => void | Promise<void>) => Promise<void> | void;
// The editor UI module and preact's test utils are loaded after the DOM stands up, as the panel tests do.
let mountTilesetCuration: (el: HTMLElement, props: { readonly port: TilesetCurationPort; readonly initialRequest: { readonly action: "open"; readonly path: string }; readonly onClose: () => void; readonly onPublished: (path: string) => void }) => ViewHandle;
before(async () => {
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  ({ mountTilesetCuration } = await import("@tk-reawakened/editor-ui"));
});
after(() => { GlobalRegistrator.unregister(); });

function sheet(colors: readonly number[]): Uint8Array {
  const detail = tilesetDetail(1)!;
  const written = writeTileset({ version: 20, detail, residue: Uint8Array.of(3, 9), tiles: colors.map((color) => {
    const pixels = new Uint8Array(32 * 32 * 3);
    for (let offset = 0; offset < pixels.length; offset += 3) pixels.set([color, 20, 30], offset);
    return { pixels };
  }) });
  ok(written.ok);
  return written.value;
}

interface Setup {
  readonly host: MemoryPlatformServices;
  readonly session: BrowserSession;
  readonly board: BoardDocument;
  readonly root: HTMLElement;
  readonly publications: string[];
  readonly panel: HTMLElement;
  dispose(): void;
}

let pending: Promise<void> = Promise.resolve();
async function flush(): Promise<void> {
  await pending;
  for (let turn = 0; turn < 10; turn += 1) await act(async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    setImmediate(resolve);
    await promise;
  });
}

async function setup(brushTile: 1 | 3): Promise<Setup> {
  const built = buildNewBoard({ name: "map", coordSystem: "2d", pixelCoordinates: false, width: 4, height: 4, layers: 2, backgroundImage: "", template: null });
  ok(built.ok);
  const host = createMemoryPlatformServices({ files: {
    [MAIN]: exampleMain(9),
    [A]: sheet([10, 20, 30]),
    [B]: sheet([70, 80]),
    [BOARD]: built.bytes,
  } });
  const opened = createBoardDocument(host.fs, createDocumentIdentity(PROJECT, BOARD), built.bytes);
  ok(opened.ok);
  const board = opened.document;
  ok(board.apply({ type: "set-tiles", gesture: "draw", cells: [{ layer: 0, x: 0, y: 0, tile: A_TILES[brushTile - 1]! }] }).ok);

  const historyFs = { ...host.fs, write: (path: string, bytes: Uint8Array) => host.fs.writeProject(PROJECT, path, bytes) };
  const workspace = createDocumentWorkspace({ projectId: PROJECT, services: host, historyStorage: { fs: historyFs, description: "Project-backed test curation history" } });
  const port = createTilesetCurationSession({
    fs: host.fs, projectId: PROJECT, workspace, owner: { mainPath: MAIN, projectFolder: "" },
    resolveOwner: async () => ({ mainPath: MAIN, layout: { projectFolder: "" } }), isCurrent: () => true, externalDocuments: () => [],
  });
  const session = createBrowserSession();
  const root = document.createElement("div");
  document.body.append(root);
  const publications: string[] = [];
  await act(() => { render(createElement(TilesetBrowser, { context: { session, fs: host.fs, layout: { projectFolder: "" }, curationPort: port }, onPublished: (path: string) => publications.push(path) }), root); });
  await flush();
  const select = root.querySelector<HTMLSelectElement>(".tkr-tileset-browser select")!;
  await act(() => { select.value = A; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await flush();
  const sources = root.querySelectorAll<HTMLButtonElement>(".tkr-tileset-browser-item .tkr-tileset-browser-source");
  equal(sources.length, 3, "the tileset browser lists the set's tiles");
  await act(() => { sources[brushTile - 1]!.click(); });
  await flush();
  equal(session.getSnapshot().selection?.reference, A_TILES[brushTile - 1]);

  const panel = document.createElement("div");
  document.body.append(panel);
  let handle: ViewHandle | undefined;
  await act(() => {
    handle = mountTilesetCuration(panel, {
      port: {
        dispatch: (request, current) => {
          const result = port.dispatch(request, current);
          pending = result.then(() => undefined, () => undefined);
          return result;
        },
      },
      initialRequest: { action: "open", path: A }, onClose: () => undefined, onPublished: (path) => publications.push(path),
    });
  });
  await flush();
  return {
    host, session, board, root, publications, panel,
    dispose: () => {
      render(null, root);
      root.remove();
      handle?.dispose();
      panel.remove();
    },
  };
}

function button(root: HTMLElement, label: string): HTMLButtonElement {
  const found = [...root.querySelectorAll("button")].find((entry) => entry.textContent?.trim() === label);
  ok(found, `missing button ${label}`);
  return found;
}

/** Shrink the open set by deleting its last slot through the curator's own draft, review and confirm. */
async function shrinkLastSlot(s: Setup): Promise<void> {
  const tiles = s.panel.querySelectorAll<HTMLButtonElement>('.tkr-curation-pane[aria-label="Left tileset"] .tkr-curation-tile');
  equal(tiles.length, 3, "the curator opens the three-slot set");
  await act(() => { tiles[2]!.click(); });
  await flush();
  await act(() => { button(s.panel, "Delete").click(); });
  await flush();
  await act(() => { button(s.panel, "Review").click(); });
  await flush();
  ok(s.panel.querySelector(".tkr-curation-review"), "the review lists the shrink");
  for (const checkbox of s.panel.querySelectorAll<HTMLInputElement>('.tkr-curation-review input[type="checkbox"]')) {
    await act(() => { checkbox.checked = true; checkbox.dispatchEvent(new Event("change", { bubbles: true })); });
  }
  await act(() => { button(s.panel, "Confirm this review").click(); });
  await flush();
  deepEqual(s.publications, [A], "the curator published the shrunk set");
  const shrunk = readTileset(s.host.bytesOf(A)!);
  ok(shrunk.ok);
  equal(shrunk.value.tiles.length, 2, "the saved set now has two slots");
}

/** Re-read the source the way the browser does after a publish; a source switch forces the same load path. */
async function reload(s: Setup): Promise<void> {
  const select = s.root.querySelector<HTMLSelectElement>(".tkr-tileset-browser select")!;
  await act(() => { select.value = B; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await flush();
  await act(() => { select.value = A; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await flush();
}

test("a removed last-slot brush is cleared on refresh while placed cells survive", async () => {
  const s = await setup(3);
  const boardBefore = s.board.serialize();
  try {
    await shrinkLastSlot(s);
    await reload(s);
    equal(s.session.getSnapshot().selection, null, "the removed last-slot brush is no longer offered");
    const labels = [...s.root.querySelectorAll(".tkr-tileset-browser-item .tkr-tileset-browser-source")].map((node) => node.textContent ?? "");
    deepEqual(labels, ["a.tst tile 1", "a.tst tile 2"], "only surviving slots remain");
    equal(boardTileAt(s.board.getSnapshot(), 0, 0, 0), A_TILES[2], "the placed cell keeps the tile it was painted with");
    deepEqual(s.board.serialize(), boardBefore, "the board is not rewritten by the refresh");
  } finally { s.dispose(); }
});

test("a surviving brush keeps its tile and takes the shrunk set's refreshed metadata", async () => {
  const s = await setup(1);
  try {
    equal(s.session.getSnapshot().selection?.autotileTileCount, 3, "the three-slot set is recorded on the brush");
    await shrinkLastSlot(s);
    await reload(s);
    const selection = s.session.getSnapshot().selection;
    ok(selection, "the surviving brush is kept");
    equal(selection.reference, A_TILES[0]);
    equal(selection.boardTile, A_TILES[0], "the surviving brush still names its board tile");
    equal(selection.autotileTileCount, 2, "the surviving brush records the shrunk slot count");
    equal(boardTileAt(s.board.getSnapshot(), 0, 0, 0), A_TILES[0], "the placed cell is unchanged");
  } finally { s.dispose(); }
});
