// The shell of story 11.4 over the real workspace, tree, tabs, layout and the in-memory host, under the same DOM shim
// as the other view tests: the Files and Game panels, the tab strip, the resizable workbench and the asset picker.
// Assertions are on the DOM and on bytes. Every action is driven from the keyboard as well as by button.
import { afterEach, after, before, test } from "node:test";
import { createHash } from "node:crypto";
import { deepEqual, equal, match, notEqual, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { createElement, render } from "preact";
import { WorkbenchCommandBar, type CommandPaletteProps } from "../dist/command-palette.js";
import {
  asMainDocument,
  createAssetPicker,
  createAssetPresentations,
  createCommandRegistry,
  createDocumentIdentity,
  openProgramDocument,
  createDocumentWorkspace,
  createLayoutModel,
  createSessionMessageLog,
  DEFAULT_WORKBENCH_PANELS,
  prepareGamePackage,
  createProjectTree,
  createTabs,
  encodeScenePng,
  type AnyDocument,
  type CommandRegistry,
  type Launcher,
} from "@tk-reawakened/editor-model";
import { platformError, platformOk, type Launch } from "@tk-reawakened/platform-services";
import { createMemoryPlatformServices, type MemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import type { ShellProps } from "@tk-reawakened/editor-ui";
import { tilesetDetail, writeTileset } from "@tk-reawakened/editor-model/testing";
import { exampleBoard, exampleCharacter, exampleMain } from "./fixtures.ts";

type Index = typeof import("../src/index.ts");
let mount: Index["mount"];
let mountShell: Index["mountShell"];
let mountAssetPicker: Index["mountAssetPicker"];
let mountEmptyExplorer: Index["mountEmptyExplorer"];
let createBrowserSession: Index["createBrowserSession"];
let commandScopeRegistry: Index["commandScopeRegistry"];
let act: (callback: () => void | Promise<void>) => Promise<void> | void;
const shellDisposers: Array<() => void> = [];

before(async () => {
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  ({ mount, mountShell, mountAssetPicker, mountEmptyExplorer, createBrowserSession, commandScopeRegistry } = await import("@tk-reawakened/editor-ui"));
});

after(() => GlobalRegistrator.unregister());

afterEach(async () => {
  const dispose = shellDisposers.splice(0);
  await act(() => { for (const disposeShell of dispose) disposeShell(); });
  document.body.replaceChildren();
});


const FILES = {
  "Main/example.gam": exampleMain(9),
  "Boards/village.brd": exampleBoard(),
  "Boards/caves/mine.brd": exampleBoard(),
  "Misc/readme.txt": new Uint8Array([2]),
};

const settle = async (): Promise<void> => {
  for (let round = 0; round < 6; round += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
};

interface Setup {
  readonly host: MemoryPlatformServices;
  readonly el: HTMLElement;
  readonly opened: AnyDocument[];
  readonly layout: ReturnType<typeof createLayoutModel>;
  readonly tabs: ReturnType<typeof createTabs>;
  readonly tree: ReturnType<typeof createProjectTree>;
  readonly workspace: ReturnType<typeof createDocumentWorkspace>;
  readonly editorSlot: () => HTMLElement | null;
  readonly openPaths: string[];
  readonly packageCalls: string[];
  readonly downloadCalls: string[];
}
interface ShellOverrides {
  readonly names?: boolean;
  readonly onNameRead?: () => void;
  readonly launcher?: Launcher;
  readonly projectLayoutForPath?: (path: string | null) => { readonly projectFolder: string };
  readonly projectLayout?: { readonly projectFolder: string };
  readonly main?: string;
  readonly mainForPath?: (path: string | null) => string | null;
  /** Route the browser's package action through the real model preflight for a draft-guard regression. */
  readonly useRealPackagePreflight?: boolean;
  /** A host that can read links, as the desktop editor is. */
  readonly readsLinks?: boolean;
  /** Hold or replace the package action so a progress message can be observed. */
  readonly onPackage?: ShellProps["onPackage"];
  readonly contextCommands?: ShellProps["contextCommands"];
  /** Use the grouped Game / Files navigator (story 11.30) instead of separate panels. */
  readonly navigator?: boolean;
  /** Called when the New menu's New Board runs. */
  readonly onNewBoard?: () => void;
  /** The shared browser session the right inspector shelf lists through. */
  readonly browserSession?: Index["createBrowserSession"] extends () => infer S ? S : never;
  /** The curator the shelf starts with, and the one it resolves per active game. */
  readonly browserCurationPort?: NonNullable<ShellProps["browser"]>["curationPort"];
  readonly browserCurationPortForPath?: ShellProps["browserCurationPortForPath"];
  readonly menuIconUrl?: ShellProps["menuIconUrl"];
  readonly onInspectorElement?: ShellProps["onInspectorElement"];
  readonly onToggleBoardInspector?: ShellProps["onToggleBoardInspector"];
  readonly onCharacterInspectorElement?: ShellProps["onCharacterInspectorElement"];
  readonly appendToBody?: boolean;
}

async function setup(
  capabilities: readonly ("folderWrite" | "fileWatch" | "openExternal")[] = ["folderWrite", "openExternal"],
  files: Readonly<Record<string, Uint8Array>> = FILES,
  overrides: ShellOverrides = {},
): Promise<Setup> {
  if (overrides.appendToBody !== true) document.body.replaceChildren();
  const host = createMemoryPlatformServices({ files, capabilities });
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: host });
  const tree = createProjectTree({ services: host, workspace });
  const tabs = createTabs(workspace);
  const layout = createLayoutModel([
    ...(overrides.navigator === true ? [
      { id: "game", title: "Game", side: "left" as const, visible: true, size: 240, minSize: 120, maxSize: 480, group: "navigator" },
      { id: "files", title: "Files", side: "left" as const, visible: false, size: 240, minSize: 120, maxSize: 480, group: "navigator" },
    ] : [
      { id: "files", title: "Files", side: "left" as const, visible: true, size: 240, minSize: 120, maxSize: 480 },
      { id: "game", title: "Game", side: "left" as const, visible: false, size: 240, minSize: 120, maxSize: 480 },
    ]),
    { id: "tileset", title: "Tileset", side: "right", visible: true, size: 240, minSize: 120, maxSize: 480 },
  ]);
  const el = document.createElement("div");
  document.body.append(el);
  const opened: AnyDocument[] = [];
  const openPaths: string[] = [];
  let slot: HTMLElement | null = null;
  const packageCalls: string[] = [];
  const downloadCalls: string[] = [];
  const packageAction: ShellProps["onPackage"] = overrides.onPackage ?? (async (mainPath, version) => {
    if (overrides.useRealPackagePreflight) {
      const packageExport = {
        sha256: async (bytes: Uint8Array) => platformOk(createHash("sha256").update(bytes).digest("hex")),
        downloadFile: async () => { throw new Error("preflight must not download a package"); },
      };
      const prepared = await prepareGamePackage({ projectId: "memory-project", signal: new AbortController().signal, checkInputState: null, workspace, services: { ...host, packageExport }, mainPath, version });
      if (!prepared.ok) return { ok: false, message: prepared.message };
      packageCalls.push(`${mainPath}@${version}`);
      return { ok: true, prepared: prepared.value };
    }
    packageCalls.push(`${mainPath}@${version}`);
    return {
      ok: true,
      prepared: {
        package: { fileName: "game.tpk", bytes: new Uint8Array([1]) },
        descriptor: { fileName: "game.tpk.json", bytes: new Uint8Array([2]) },
        includedFiles: ["Main/example.gam"],
        excludedFiles: ["Saved/save.sav"],
      },
    };
  });
  const names = createAssetPresentations({ projectId: "memory-project", fs: { ...host.fs, readProject: (...args) => {
    overrides.onNameRead?.();
    return host.fs.readProject(...args);
  } }, workspace, show: async (path) => {
    const result = await tree.open(path);
    if (result.ok && result.via === "document") tabs.open(result.document);
  }, document: workspace.document });
  let disposeShell = (): void => {};
  await act(() => {
    const shellHandle = mountShell(el, {
      layout,
      tabs,
      tree,
      projectLayout: overrides.projectLayout ?? { projectFolder: "" },
      ...(overrides.main === undefined ? {} : { main: overrides.main }),
      ...(overrides.projectLayoutForPath === undefined ? {} : { projectLayoutForPath: overrides.projectLayoutForPath }),
      ...(overrides.mainForPath === undefined ? {} : { mainForPath: overrides.mainForPath }),
      ...(overrides.launcher === undefined ? {} : { launcher: overrides.launcher }),
      ...(overrides.contextCommands === undefined ? {} : { contextCommands: overrides.contextCommands }),
      ...(overrides.onNewBoard === undefined ? {} : { onNewBoard: overrides.onNewBoard }),
      ...(overrides.browserSession === undefined ? {} : {
        browser: {
          session: overrides.browserSession,
          fs: host.fs,
          layout: overrides.projectLayout ?? { projectFolder: "" },
          curationPort: overrides.browserCurationPort ?? null,
        },
      }),
      ...(overrides.browserCurationPortForPath === undefined ? {} : { browserCurationPortForPath: overrides.browserCurationPortForPath }),
      ...(overrides.navigator === true ? { projectName: "Example" } : {}),
      ...(overrides.menuIconUrl === undefined ? {} : { menuIconUrl: overrides.menuIconUrl }),
      fs: overrides.readsLinks === true ? { ...host.fs, readLink: async () => { throw new Error("nothing is read"); } } : host.fs,
      onOpened: (result) => {
        if (result.via === "document") {
          opened.push(result.document);
          tabs.open(result.document);
        }
      },
      onOpenPath: (path) => {
        openPaths.push(path);
        void tree.open(path).then((result) => {
          if (result.ok && result.via === "document") tabs.open(result.document);
        });
      },
      ...(overrides.names === true ? { presentations: names } : {}),
      onPackage: packageAction,
      onDownload: async (artifact) => {
        downloadCalls.push(artifact.fileName);
        return { ok: true };
      },
      ...(overrides.onInspectorElement === undefined ? {} : { onInspectorElement: overrides.onInspectorElement }),
      ...(overrides.onToggleBoardInspector === undefined ? {} : { onToggleBoardInspector: overrides.onToggleBoardInspector }),
      ...(overrides.onCharacterInspectorElement === undefined ? {} : { onCharacterInspectorElement: overrides.onCharacterInspectorElement }),
      onEditorElement: (element) => { slot = element; },
    });
    disposeShell = () => shellHandle.dispose();
  });
  shellDisposers.push(disposeShell);
  await settle();
  return { host, el, opened, layout, tabs, tree, workspace, editorSlot: () => slot, openPaths, packageCalls, downloadCalls };
}

const key = async (target: Element, name: string, init: KeyboardEventInit = {}): Promise<void> => {
  await act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init })); });
  await settle();
};
const row = (el: HTMLElement, name: string): HTMLElement => {
  const found = [...el.querySelectorAll<HTMLElement>('[role="treeitem"]')].find((node) => node.querySelector(".tkr-files-name")?.textContent?.trim() === name);
  if (found === undefined) throw new Error(`no row ${name}: ${[...el.querySelectorAll('[role="treeitem"]')].map((node) => node.textContent).join(", ")}`);
  return found;
};
const button = (el: HTMLElement, label: string): HTMLButtonElement => {
  const found = [...el.querySelectorAll<HTMLButtonElement>("button")].find((node) => node.textContent?.trim() === label || node.getAttribute("aria-label") === label);
  if (found === undefined) throw new Error(`no button ${label}`);
  return found;
};
const click = async (target: Element): Promise<void> => {
  await act(() => { (target as HTMLElement).click(); });
  await settle();
};
/** Open an element's right-click menu and run one of its items (story 11.30). */
const contextMenuItem = async (el: HTMLElement, target: Element, item: string): Promise<void> => {
  await act(() => { target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
  await settle();
  const found = [...el.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((node) => node.querySelector("span")?.textContent === item);
  if (found === undefined) throw new Error(`no menu item ${item}: ${[...el.querySelectorAll('[role="menuitem"]')].map((node) => node.textContent).join(", ")}`);
  await click(found);
};
/** Open a header menu by its button's text and run one of its items (story 11.30). */
const menuItem = async (el: HTMLElement, menu: string, item: string): Promise<void> => {
  await click(button(el, menu));
  // The application menu opens on its category list; the project's own actions are under File.
  if (menu === "Application menu") {
    const file = [...el.querySelectorAll<HTMLButtonElement>(".tkr-app-menu-category")].find((node) => node.querySelector("span")?.textContent === "File");
    if (file === undefined) throw new Error("no File category in the application menu");
    await click(file);
  }
  const found = [...el.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((node) => node.querySelector("span")?.textContent === item);
  if (found === undefined) throw new Error(`no menu item ${item} in ${menu}`);
  await click(found);
};

test("hosts without split commands do not render split chrome", async () => {
  const s = await setup();
  equal(s.el.querySelector(".tkr-split-commands"), null);
  equal(s.el.querySelector(".tkr-browser-split-pane"), null);
});
test("the browser header brands the application menu and groups available dock controls", async () => {
  const s = await setup(["folderWrite", "openExternal"], FILES, { menuIconUrl: "/dist/tkr-32.png" });
  const menu = s.el.querySelector<HTMLButtonElement>(".tkr-app-menu-button");
  ok(menu);
  const labelId = menu.querySelector(".tkr-app-menu-label")?.id;
  const purposeId = menu.getAttribute("aria-labelledby")?.split(" ")[1];
  ok(labelId);
  ok(purposeId);
  equal(menu.getAttribute("aria-labelledby"), `${labelId} ${purposeId}`);
  equal(menu.querySelector(".tkr-app-menu-label")?.textContent, "Reawakened Editor");
  equal(menu.querySelector(`[id="${purposeId}"]`)?.textContent, "Application menu");
  equal(menu.querySelector(".tkr-app-menu-indicator")?.getAttribute("aria-hidden"), "true");
  equal(menu.querySelector(".tkr-app-menu-brand")?.getAttribute("alt"), "");

  const controls = s.el.querySelector<HTMLElement>('[role="group"][aria-label="Panel visibility"]');
  ok(controls !== null, "browser dock controls have a named group");
  deepEqual([...controls.querySelectorAll<HTMLButtonElement>("button")].map((control) => control.getAttribute("aria-label")), [
    "Collapse left sidebar",
  ], "only available docks have controls");
  equal(s.el.querySelector(".tkr-dock-left .tkr-dock-collapse-btn"), null, "browser controls replace the per-dock collapse buttons");

  const left = controls.querySelector<HTMLButtonElement>('[data-command="workbench.collapseSide.left"]')!;
  equal(left.getAttribute("aria-pressed"), "true");
  await click(left);
  equal(left.getAttribute("aria-pressed"), "false");
  await click(left);
  equal(left.getAttribute("aria-pressed"), "true");
});

test("browser inspector controls reference unique slots per shell", async () => {
  const mountBoardShell = async (appendToBody: boolean): Promise<Setup> => {
    const s = await setup(["folderWrite", "openExternal"], FILES, {
      menuIconUrl: "/dist/tkr-32.png",
      onInspectorElement: () => {},
      onToggleBoardInspector: () => {},
      appendToBody,
    });
    const opened = await s.tree.open("Boards/village.brd");
    if (!opened.ok || opened.via !== "document") throw new Error("could not open the board fixture");
    await act(() => { s.tabs.open(opened.document); });
    await settle();
    return s;
  };
  const first = await mountBoardShell(false);
  const second = await mountBoardShell(true);
  const controlsId = (s: Setup): string => {
    const button = s.el.querySelector<HTMLButtonElement>('[data-command="workbench.collapseSide.right"]');
    ok(button, "browser right toggle is rendered for an open board");
    const id = button.getAttribute("aria-controls");
    ok(id);
    equal(s.el.querySelector<HTMLElement>(".tkr-workbench-inspector")?.id, id);
    return id;
  };
  notEqual(controlsId(first), controlsId(second));
});

test("non-browser workbench keeps collapse controls in dock headers", async () => {
  const s = await setup();
  equal(s.el.querySelector('[role="group"][aria-label="Panel visibility"]'), null);
  ok(s.el.querySelector(".tkr-dock-left .tkr-dock-collapse-btn") !== null);
});


test("the Files panel lists the project, is one tab stop, and moves, expands and opens with the keyboard", async () => {
  const s = await setup();
  equal(s.el.querySelector('[role="tree"]')?.getAttribute("aria-label"), "Project files");
  const tabStops = s.el.querySelectorAll('[role="treeitem"][tabindex="0"]');
  equal(tabStops.length, 1, "one row is in the tab order");
  const boards = row(s.el, "Boards");
  equal(boards.getAttribute("aria-expanded"), "false");
  equal(boards.querySelector(".tkr-nav-kind")?.getAttribute("data-kind"), "Folder", "a folder row names its kind");
  await click(boards);
  await key(boards, "ArrowRight");
  equal(row(s.el, "Boards").getAttribute("aria-expanded"), "true");
  await key(row(s.el, "Boards"), "ArrowDown");
  equal(document.activeElement, row(s.el, "caves"), "Down moves to the next row and focuses it");
  await key(row(s.el, "caves"), "ArrowLeft");
  equal(document.activeElement, row(s.el, "Boards"), "Left on a closed folder goes to its parent");
  await key(row(s.el, "Boards"), "End");
  equal(document.activeElement, row(s.el, "Misc"));
  await key(row(s.el, "Boards"), "Home");

  await key(row(s.el, "Boards"), "ArrowRight");
  await key(row(s.el, "Boards"), "ArrowDown");
  await key(row(s.el, "caves"), "ArrowDown");
  equal(document.activeElement, row(s.el, "village.brd"));
  await key(row(s.el, "village.brd"), "Enter");
  equal(s.opened.length, 1);
  equal(s.opened[0]?.kind, "board");
  equal(s.tabs.getSnapshot().tabs.length, 1);
  match(row(s.el, "village.brd").getAttribute("aria-label") ?? "", /board editor, open$/);
  equal(row(s.el, "village.brd").querySelector(".tkr-nav-kind")?.getAttribute("data-kind"), "Board", "a file row names its asset kind");
});

test("rows say what opening them does, including a file this host cannot open", async () => {
  const withOs = await setup(["folderWrite", "openExternal"]);
  await click(row(withOs.el, "Misc"));
  await key(row(withOs.el, "Misc"), "Enter");
  match(row(withOs.el, "readme.txt").getAttribute("aria-label") ?? "", /opens in another application/);
  // Enter runs files.open on the selected row; the roving tab stop keeps the focused row and the selected row the same.
  await click(row(withOs.el, "readme.txt"));
  await key(row(withOs.el, "readme.txt"), "Enter");
  deepEqual(withOs.host.openedExternally, ["Misc/readme.txt"]);

  const plain = await setup(["folderWrite"]);
  await click(row(plain.el, "Misc"));
  await key(row(plain.el, "Misc"), "Enter");
  match(row(plain.el, "readme.txt").getAttribute("aria-label") ?? "", /cannot be opened here/);
  await click(row(plain.el, "readme.txt"));
  await key(row(plain.el, "readme.txt"), "Enter");
  const alert = plain.el.querySelector(".tkr-files-message");
  equal(alert?.getAttribute("role"), "alert");
  match(alert?.textContent ?? "", /this host cannot open it in another application/);
  deepEqual(plain.host.openedExternally, []);
});

test("an image row says the file opens the read-only image viewer", async () => {
  const png = encodeScenePng({ w: 1, h: 1, rgba: new Uint8Array([1, 2, 3, 255]) });
  const s = await setup(["folderWrite"], { ...FILES, "Bitmap/picture.png": png });
  await click(row(s.el, "Bitmap"));
  await key(row(s.el, "Bitmap"), "ArrowRight");
  const label = row(s.el, "picture.png").getAttribute("aria-label") ?? "";
  match(label, /read-only image viewer$/);
  equal(/cannot be opened here/.test(label), false, "an image is not described as unopenable");
});

test("an audio row says the file opens the read-only audio player", async () => {
  const s = await setup(["folderWrite"], { ...FILES, "Media/theme.mid": Uint8Array.of(77, 84, 104, 100) });
  await click(row(s.el, "Media"));
  await key(row(s.el, "Media"), "ArrowRight");
  const label = row(s.el, "theme.mid").getAttribute("aria-label") ?? "";
  match(label, /read-only audio player$/);
  equal(/cannot be opened here/.test(label), false, "an audio file is not described as unopenable");
});

test("a Files menu opened after a key that moved nowhere still has the keyboard (#5371)", async () => {
  const s = await setup();
  const rows = (): HTMLElement[] => [...s.el.querySelectorAll<HTMLElement>('.tkr-files-tree [role="treeitem"]')];
  await click(rows().at(-1)!);
  await key(rows().at(-1)!, "ArrowDown");
  await act(() => { rows().at(-1)!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
  const item = s.el.querySelector('.tkr-files-context [role^="menuitem"]');
  ok(item !== null && document.activeElement === item, "the first menu item has the keyboard, not the row");
});

test("an arrow key onto the selected Files row moves the keyboard there (#5373)", async () => {
  const s = await setup();
  const rows = (): HTMLElement[] => [...s.el.querySelectorAll<HTMLElement>('.tkr-files-tree [role="treeitem"]')];
  await click(rows()[0]!);
  // A press dragged off a row focuses it without choosing it.
  await act(() => { rows()[1]!.focus(); });
  await key(rows()[1]!, "ArrowUp");
  ok(document.activeElement === rows()[0], "the selected row has the keyboard");
});

test("rename and delete work from F2 and Delete and from the row's right-click menu, refuse an open document, and delete asks", async () => {
  const s = await setup();
  await click(row(s.el, "Boards"));
  await key(row(s.el, "Boards"), "ArrowRight");
  await click(row(s.el, "village.brd"));
  await key(row(s.el, "village.brd"), "Enter");
  await key(row(s.el, "village.brd"), "F2");
  const field = s.el.querySelector<HTMLInputElement>('.tkr-files-rename-row input');
  ok(field !== null && field.value === "village.brd", "F2 opens the rename field with the current name");
  await act(() => { field.value = "town.brd"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await key(field, "Enter");
  match(s.el.querySelector(".tkr-files-message")?.textContent ?? "", /is open\. Close it before renaming/);
  notEqual(s.host.bytesOf("Boards/village.brd"), undefined, "nothing was renamed under an open document");
  await key(field, "Escape");
  equal(s.el.querySelector(".tkr-files-rename-row"), null);

  await key(row(s.el, "village.brd"), "Delete");
  match(s.el.querySelector(".tkr-files-message")?.textContent ?? "", /Close it before deleting/);
  equal(s.host.questions.length, 0);

  await s.tabs.close(s.opened[0]!.identity.key);
  await settle();
  await click(row(s.el, "village.brd"));
  await contextMenuItem(s.el, row(s.el, "village.brd"), "Rename Selected File…");
  const again = s.el.querySelector<HTMLInputElement>('.tkr-files-rename-row input')!;
  await act(() => { again.value = "town.brd"; again.dispatchEvent(new Event("input", { bubbles: true })); });
  await click(button(s.el, "Rename"));
  ok(s.host.bytesOf("Boards/town.brd") !== undefined);
  equal(s.host.bytesOf("Boards/village.brd"), undefined);
  s.host.answerQuestions("delete");
  await key(row(s.el, "town.brd"), "Delete");
  equal(s.host.bytesOf("Boards/town.brd"), undefined);
  match(s.host.questions[0]?.message ?? "", /Delete Boards\/town\.brd\?/);
});

test("after a delete in Files, the keyboard goes to the next row, or to the last one left (#5357)", async () => {
  const s = await setup(undefined, { ...FILES, "Boards/a.brd": exampleBoard(), "Boards/b.brd": exampleBoard(), "zz.txt": new Uint8Array(1) });
  const focused = (): string => document.activeElement?.querySelector(".tkr-files-name")?.textContent?.trim() ?? "";
  const names = (): string[] => [...s.el.querySelectorAll('[role="treeitem"] .tkr-files-name')].map((node) => node.textContent?.trim() ?? "");
  await click(row(s.el, "Boards"));
  await key(row(s.el, "Boards"), "ArrowRight");
  const remove = async (name: string, answer: "delete" | "cancel"): Promise<void> => {
    row(s.el, name).focus();
    await click(row(s.el, name));
    s.host.answerQuestions(answer);
    // Not inside `act`, which would join the list's change and the end of the delete into one render.
    row(s.el, name).dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }));
    for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
    await settle();
  };
  const middle = names()[names().indexOf("a.brd") + 1]!;
  await remove("a.brd", "cancel");
  equal(focused(), "a.brd", "Cancel leaves the keyboard on the file");
  await remove("a.brd", "delete");
  ok(!names().includes("a.brd"));
  equal(focused(), middle);
  const last = names().at(-1)!;
  const before = names().at(-2)!;
  await remove(last, "delete");
  ok(!names().includes(last));
  equal(focused(), before);
  await key(row(s.el, before), "ArrowUp");
  equal(focused(), names().at(-2), "and the arrow keys go on from there");
});

test("the Game panel groups files by what they are, offers only files with an editor, and opens the same document as Files", async () => {
  const s = await setup();
  await act(() => { s.layout.show("game"); });
  await settle();
  const group = s.el.querySelector('[role="group"][aria-label="Boards"]');
  ok(group !== null);
  const files = [...group.querySelectorAll<HTMLButtonElement>("button.tkr-game-file")].map((node) => node.textContent);
  deepEqual(files, ["caves/mine.brd", "village.brd"]);
  equal(button(s.el, "Boards/village.brd").querySelector(".tkr-nav-kind")?.getAttribute("data-kind"), "Board", "a Game row names its asset kind");
  const animations = s.el.querySelector('[role="group"][aria-label="Animations"]');
  equal(animations?.querySelector("button.tkr-game-file")?.getAttribute("aria-disabled"), "true");
  match(animations?.querySelector("button.tkr-game-file")?.getAttribute("aria-label") ?? "", /no editor for this file yet/);
  equal(animations?.querySelector(".tkr-nav-kind")?.getAttribute("data-kind"), "File", "a disabled row still names what it is");

  await click(button(s.el, "Boards/village.brd"));
  deepEqual(s.openPaths, ["Boards/village.brd"]);
  equal(s.tabs.getSnapshot().tabs.length, 1);
  await click(row(s.el, "Boards"));
  await key(row(s.el, "Boards"), "ArrowRight");
  await key(row(s.el, "Boards"), "ArrowDown");
  await key(row(s.el, "caves"), "ArrowDown");
  await key(row(s.el, "village.brd"), "Enter");
  equal(s.tabs.getSnapshot().tabs.length, 1, "the same document from the other route is the same tab");
  equal(s.workspace.documents().length, 1);
  await key(button(s.el, "Boards/village.brd"), "ArrowDown");
  equal(document.activeElement?.getAttribute("aria-label"), "Misc/readme.txt, no editor for this file yet", "arrow keys move on through the groups");
  await key(document.activeElement ?? s.el, "ArrowDown");
  equal(document.activeElement?.getAttribute("aria-label"), "Misc/readme.txt, no editor for this file yet", "and stop at the last file");
});

test("tab selection does not reread Game names, but opening a tab does (#5434)", async () => {
  let reads = 0;
  const files = { ...FILES, ...Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`Chrs/${i}.tem`, exampleCharacter()])) };
  const s = await setup(["folderWrite"], files, { names: true, onNameRead: () => { reads += 1; } });
  await act(() => { s.layout.show("game"); });
  await settle();
  await act(() => { s.tabs.openView({ key: "one", title: "One", kind: "run", close: () => {} }); });
  await settle();
  const afterFirst = reads;
  await act(() => { s.tabs.openView({ key: "two", title: "Two", kind: "run", close: () => {} }); });
  await settle();
  ok(reads >= afterFirst + 20, "a new tab refreshes the list");
  const afterSecond = reads;
  for (const tab of ["one", "two", "one", "two"]) {
    await act(() => { s.tabs.activate(tab); });
    await settle();
  }
  equal(reads, afterSecond, "unrelated tab publishes incur zero name reads");
});

test("a friendly name is set, shown beside the file name, described and cleared from the Game list with the keyboard (#3186)", async () => {
  const s = await setup(["folderWrite"], FILES, { names: true });
  await act(() => { s.layout.show("game"); });
  await settle();
  const boardRow = (): HTMLButtonElement => s.el.querySelector<HTMLButtonElement>('.tkr-game-file[data-path="Boards/village.brd"]')!;
  const before = await s.host.fs.read("Boards/village.brd");
  ok(before.ok);
  equal((await s.host.fs.stat("project.tkrproj")).ok, false, "showing the list writes nothing");

  const rename = async (name: string, description: string): Promise<void> => {
    await act(() => { boardRow().focus(); boardRow().dispatchEvent(new FocusEvent("focusin", { bubbles: true })); });
    await click(boardRow());
    await act(() => { boardRow().focus(); });
    await key(boardRow(), "F2", { shiftKey: true });
    const dialog = s.el.querySelector("dialog.tkr-asset-details");
    ok(dialog !== null && dialog !== undefined, "Shift+F2 opens the dialog");
    const input = dialog.querySelector("input")!;
    const text = dialog.querySelector("textarea")!;
    await act(() => { input.value = name; input.dispatchEvent(new Event("input", { bubbles: true })); text.value = description; text.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(dialog.querySelector('[data-command="details.apply"]')!);
    ok(s.el.querySelector("dialog.tkr-asset-details") === null, `a saved name closes the dialog: ${dialog.textContent}`);
    ok(document.activeElement === boardRow(), `the row has the keyboard again, not ${document.activeElement?.outerHTML.slice(0, 120)}`);
  };

  await rename("Village square", "Where the story starts.");
  equal(boardRow().querySelector(".tkr-game-file-name")?.textContent, "Village square");
  equal(boardRow().querySelector(".tkr-named-file")?.textContent, "village.brd");
  equal(boardRow().getAttribute("aria-label"), "Village square, Boards/village.brd");
  const described = s.el.querySelector(`#${boardRow().getAttribute("aria-describedby")}`);
  equal(described?.textContent, "Where the story starts.");
  const disclose = button(s.el, "Show description, Village square");
  await click(disclose);
  equal(disclose.getAttribute("aria-expanded"), "true");
  await key(boardRow(), "Escape");
  equal(boardRow().closest("li")?.getAttribute("data-dismissed"), "true");
  const after = await s.host.fs.read("Boards/village.brd");
  ok(after.ok);
  deepEqual(after.value, before.value, "the board file is untouched");

  await rename("", "");
  equal(boardRow().querySelector(".tkr-game-file-name")?.textContent, "village.brd");
  equal(boardRow().getAttribute("aria-describedby"), null);

  const other = [...s.el.querySelectorAll<HTMLButtonElement>(".tkr-game-file[data-path]")].find((row) => row !== boardRow())!;
  await act(() => { other.focus(); other.dispatchEvent(new FocusEvent("focusin", { bubbles: true })); });
  equal(other.tabIndex, 0, "the row that holds the keyboard is the current one, which Shift+F2 acts on");

  // The palette offers it, and the list is no focus scope: an open editor keeps its own commands.
  equal(s.el.querySelector(".tkr-game[data-tkr-command-scope]"), null);
  await act(() => { boardRow().focus(); });
  await key(boardRow(), "P", { ctrlKey: true, shiftKey: true });
  const search = s.el.ownerDocument.querySelector<HTMLInputElement>(".tkr-command-palette-overlay input")!;
  await act(() => { search.value = "Edit Friendly Name"; search.dispatchEvent(new Event("input", { bubbles: true })); });
  await key(search, "Enter");
  await settle();
  ok(s.el.querySelector("dialog.tkr-asset-details") !== null, "running it from the palette opens the dialog");
});

test("the Files list offers a friendly name beside Rename, and Shift+F2 does not rename (#3187)", async () => {
  const s = await setup(["folderWrite"], FILES, { names: true });
  await click(row(s.el, "Boards"));
  await key(row(s.el, "Boards"), "ArrowRight");
  await click(row(s.el, "village.brd"));
  await key(row(s.el, "village.brd"), "F2", { shiftKey: true });
  ok(s.el.querySelector(".tkr-files-rename-row") === null, "the file is not being renamed");
  const dialog = s.el.querySelector("dialog.tkr-asset-details")!;
  const input = dialog.querySelector("input")!;
  await act(() => { input.value = "Village square"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await click(dialog.querySelector('[data-command="details.apply"]')!);
  ok(s.el.querySelector("dialog.tkr-asset-details") === null, dialog.textContent ?? "");
  equal((await s.host.fs.stat("Boards/village.brd")).ok, true, "the file keeps its name");
  await act(() => { s.layout.show("game"); });
  await settle();
  equal(s.el.querySelector('.tkr-game-file[data-path="Boards/village.brd"] .tkr-game-file-name')?.textContent, "Village square");
});

test("the Game list's groups are made, filled, renamed, removed and brought back from the keyboard (#3185)", async () => {
  const s = await setup(["folderWrite"], FILES, { names: true });
  await act(() => { s.layout.show("game"); });
  await settle();
  const boardRow = (): HTMLButtonElement => s.el.querySelector<HTMLButtonElement>('.tkr-game-file[data-path="Boards/village.brd"]')!;
  const toggle = (): HTMLButtonElement | null => s.el.querySelector<HTMLButtonElement>(".tkr-game-subgroup-toggle");
  const fill = async (value: string): Promise<void> => {
    const input = s.el.querySelector<HTMLInputElement>("dialog.tkr-asset-details input")!;
    await act(() => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(s.el.querySelector('dialog [data-command="group.apply"]')!);
  };
  const run = async (command: string): Promise<void> => {
    await click(s.el.querySelector(`.tkr-game [data-command="${command}"]`)!);
  };
  const before = await s.host.fs.read("Boards/village.brd");
  ok(before.ok);

  await act(() => { boardRow().focus(); boardRow().dispatchEvent(new FocusEvent("focusin", { bubbles: true })); });
  // The touch way in: the selected row's button opens its menu, and every other row keeps the same room.
  const rows = [...s.el.querySelectorAll(".tkr-game-row")];
  ok(rows.every((entry) => entry.querySelector(".tkr-game-row-action") !== null), "each row holds the room");
  await click(boardRow().closest("li")!.querySelector('button[aria-label="File actions"]')!);
  const item = [...s.el.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((node) => node.textContent?.startsWith("Move to Group"));
  await click(item!);
  await fill("Towns");
  ok(s.el.querySelector("dialog.tkr-asset-details") === null, s.el.textContent ?? "");
  equal(toggle()?.querySelector(".tkr-game-group-label")?.textContent, "Towns");
  ok(boardRow().closest(".tkr-game-subgroup") !== null, "the board shows inside its group");
  ok(document.activeElement === boardRow(), "and keeps the keyboard where it now is");

  await click(toggle()!);
  equal(toggle()!.getAttribute("aria-expanded"), "false");
  await act(() => { toggle()!.focus(); toggle()!.dispatchEvent(new FocusEvent("focus")); });
  await run("game.renameGroup");
  await fill("Villages");
  equal(toggle()?.querySelector(".tkr-game-group-label")?.textContent, "Villages");

  await run("game.removeGroup");
  equal(toggle(), null);
  ok(boardRow().closest(".tkr-game-subgroup") === null, "its file is ungrouped, not deleted");
  await run("game.undoRemoveGroup");
  equal(toggle()?.querySelector(".tkr-game-group-label")?.textContent, "Villages");
  ok(document.activeElement === toggle(), "the group that came back has the keyboard");
  ok(boardRow().closest(".tkr-game-subgroup") !== null);

  const after = await s.host.fs.read("Boards/village.brd");
  ok(after.ok);
  deepEqual(after.value, before.value);
});

test("tabs show unsaved work, move with the arrow keys, and a refused close says why and keeps the document", async () => {
  const s = await setup();
  await click(row(s.el, "Boards"));
  await key(row(s.el, "Boards"), "ArrowRight");
  await click(row(s.el, "village.brd"));
  await key(row(s.el, "village.brd"), "Enter");
  await key(row(s.el, "caves"), "ArrowUp");
  await key(row(s.el, "Boards"), "ArrowRight");
  await key(row(s.el, "caves"), "Enter");
  await key(row(s.el, "mine.brd"), "Enter");
  const tabs = [...s.el.querySelectorAll<HTMLElement>('[role="tab"]')];
  equal(tabs.length, 2);
  equal(tabs.filter((tab) => tab.getAttribute("aria-selected") === "true").length, 1);
  await key(s.el.querySelector('[role="tab"][aria-selected="true"]')!, "ArrowLeft");
  equal(s.el.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute("aria-label"), "Boards/village.brd");
  equal(document.activeElement?.getAttribute("aria-label"), "Boards/village.brd", "focus follows the tab");

  ok(s.opened[0]!.apply({ type: "set-tile", layer: 0, x: 0, y: 0, tile: "village.tst2" }).ok);
  await settle();
  match(s.el.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute("aria-label") ?? "", /unsaved changes$/);
  await key(s.el.querySelector('[role="tab"][aria-selected="true"]')!, "Delete");
  match(s.el.querySelector(".tkr-tabs-notice")?.textContent ?? "", /was not closed/);
  equal(s.tabs.getSnapshot().tabs.length, 2, "the unsaved document stays open");
});

test("panels show, hide and resize from drawer collapse icons and the keyboard, and hiding keeps the document", async () => {
  const s = await setup();
  const files = (): HTMLElement | null => s.el.querySelector("#tkr-panel-files");
  ok(files() !== null);
  equal(s.el.querySelector("#tkr-panel-game"), null, "a hidden panel draws nothing");
  await act(() => { s.layout.show("game"); });
  await settle();
  ok(s.el.querySelector("#tkr-panel-game") !== null);
  const collapseLeft = button(s.el, "Collapse left sidebar");
  equal(collapseLeft.getAttribute("aria-pressed"), "true");

  const separator = s.el.querySelector<HTMLElement>('[role="separator"][aria-label="Resize Files"]')!;
  equal(separator.getAttribute("aria-valuenow"), "240");
  ok(files()?.classList.contains("tkr-size-15"), "the size is a class (240 = 15 × 16), not a style attribute");
  await key(separator, "ArrowRight");
  equal(s.el.querySelector('[role="separator"][aria-label="Resize Files"]')?.getAttribute("aria-valuenow"), "256");
  ok(files()?.classList.contains("tkr-size-16"));
  const resized = s.el.querySelector<HTMLElement>('[role="separator"][aria-label="Resize Files"]')!;
  await key(resized, "ArrowLeft", { shiftKey: true });
  equal(s.el.querySelector('[role="separator"][aria-label="Resize Files"]')?.getAttribute("aria-valuenow"), "192");
  for (let step = 0; step < 20; step += 1) await key(s.el.querySelector('[role="separator"][aria-label="Resize Files"]')!, "ArrowLeft", { shiftKey: true });
  equal(s.el.querySelector('[role="separator"][aria-label="Resize Files"]')?.getAttribute("aria-valuenow"), "128", "the size stops at the panel's minimum (120 rounds up to a whole step)");

  await click(row(s.el, "Boards"));
  await key(row(s.el, "Boards"), "ArrowRight");
  await click(row(s.el, "village.brd"));
  await key(row(s.el, "village.brd"), "Enter");
  ok(s.opened[0]!.apply({ type: "set-tile", layer: 0, x: 0, y: 0, tile: "village.tst2" }).ok);
  await key(s.el.querySelector('[role="separator"][aria-label="Resize Files"]')!, "Enter");
  equal(files(), null, "Enter on the separator hides the panel");
  equal(s.workspace.documents().length, 1, "hiding a panel leaves the document open");
  equal(s.opened[0]!.getSnapshot().dirty, true, "and its unsaved edit untouched");
  await click(button(s.el, "Collapse left sidebar"));
  equal(s.el.querySelector("#tkr-panel-files"), null);
  await click(button(s.el, "Expand left sidebar"));
  ok(files() !== null);
  ok(s.editorSlot() !== null, "the editor slot is offered to the host");
});

test("the Game list marks the file a view tab shows, whatever the tab is called (#5338)", async () => {
  const s = await setup(undefined, { ...FILES, "Media/theme.wav": new Uint8Array([1]) }, { navigator: true });
  await settle();
  const marked = (): (string | null)[] => [...s.el.querySelectorAll('.tkr-game-file[aria-current="true"]')].map((node) => node.getAttribute("aria-label"));
  await act(() => { s.tabs.openView({ key: "audio:1", title: "Audio: theme", kind: "audio-player", file: "Media/theme.wav", close: () => {} }); });
  await settle();
  deepEqual(marked().map((label) => label?.split(",")[0]), ["Media/theme.wav"]);
  await act(() => { s.tabs.openView({ key: "run:1", title: "Running game", kind: "run", close: () => {} }); });
  await settle();
  deepEqual(marked(), [], "a view of no file marks nothing");
});

async function collapseFromPalette(el: HTMLElement): Promise<void> {
  await key(document.activeElement!, "P", { ctrlKey: true, shiftKey: true });
  const search = el.ownerDocument.querySelector<HTMLInputElement>(".tkr-command-palette-overlay input")!;
  await act(() => { search.value = "Collapse All"; search.dispatchEvent(new Event("input", { bubbles: true })); });
  await key(search, "Enter");
  await settle();
}

test("Collapse All keeps the keyboard in the list it folds, and folds both lists when the sidebar is hidden (#5338)", async () => {
  const s = await setup(undefined, FILES, { navigator: true });
  await settle();
  const openGroups = (): number => s.el.querySelectorAll('.tkr-game-group-toggle[aria-expanded="true"]').length;
  const filesShown = (): boolean => [...s.el.querySelectorAll('#tkr-panel-files [role="treeitem"]')].some((node) => node.getAttribute("aria-label")!.startsWith("village.brd"));
  ok(openGroups() > 1);
  button(s.el, "Boards/village.brd").focus();
  await collapseFromPalette(s.el);
  equal(openGroups(), 0);
  ok(document.activeElement === s.el.querySelector('[role="group"][aria-label="Boards"] .tkr-game-group-toggle'), "the folded file's group has the keyboard");

  await act(() => { s.layout.show("files"); });
  await click(row(s.el, "Boards"));
  await key(row(s.el, "Boards"), "ArrowRight");
  await key(row(s.el, "Boards"), "ArrowDown");
  await key(row(s.el, "caves"), "ArrowDown");
  equal(document.activeElement, row(s.el, "village.brd"));
  await collapseFromPalette(s.el);
  equal(filesShown(), false);
  equal(document.activeElement?.getAttribute("role"), "treeitem", "a row that is still listed has the keyboard");

  await key(row(s.el, "Boards"), "ArrowRight");
  await act(() => { s.layout.show("game"); });
  for (const toggle of s.el.querySelectorAll<HTMLButtonElement>('.tkr-game-group-toggle[aria-expanded="false"]')) await click(toggle);
  ok(openGroups() > 1, "the groups are open");
  ok(filesShown(), "the folder is open");
  await act(() => { s.layout.hide("game"); });
  await collapseFromPalette(s.el);
  await act(() => { s.layout.show("game"); });
  await settle();
  ok(s.el.querySelector(".tkr-game-group-toggle") !== null);
  equal(openGroups(), 0, "Game comes back folded");
  await act(() => { s.layout.show("files"); });
  await settle();
  equal(filesShown(), false, "and so does Files");
  await act(() => { s.layout.hide("files"); });
  await act(() => { s.layout.show("game"); });
  await settle();
  ok(openGroups() > 1, "a request already answered is not answered again");
});

test("a Files row the user has left does not take the keyboard back when it disappears (#5338)", async () => {
  const s = await setup(undefined, FILES, { navigator: true });
  await settle();
  await act(() => { s.layout.show("files"); });
  await click(row(s.el, "Boards"));
  await key(row(s.el, "Boards"), "ArrowRight");
  const left = row(s.el, "village.brd");
  await act(async () => { left.focus(); });
  await act(async () => { left.blur(); });
  await settle();
  equal(document.activeElement?.tagName, "BODY");
  await collapseFromPalette(s.el);
  ok(![...s.el.querySelectorAll('#tkr-panel-files [role="treeitem"]')].includes(left), "the row is gone");
  equal(document.activeElement?.tagName, "BODY", "and the keyboard stays where the user left it");

  // Another window in front is not leaving the row: the list still hands the keyboard over.
  await key(row(s.el, "Boards"), "ArrowRight");
  const kept = row(s.el, "village.brd");
  await act(async () => { kept.focus(); });
  await act(async () => { kept.dispatchEvent(new FocusEvent("focusout", { bubbles: true })); });
  ok(document.activeElement === kept);
  await act(async () => { s.tree.collapseAll(); });
  equal(document.activeElement?.getAttribute("role"), "treeitem", "a row that is still listed has the keyboard");
});

test("a request to fold the Game list before its first listing arrives is kept (#5338)", async () => {
  const [{ GameView }, { CommandScope }] = await Promise.all([import("../dist/game-view.js"), import("../dist/command-scope.js")]);
  const commands = createCommandRegistry();
  commands.register({ id: "game.openSettings", label: "Game settings", category: "View", run: () => {} });
  const host = createMemoryPlatformServices({ files: FILES, capabilities: [] });
  const el = document.createElement("div");
  document.body.append(el);
  let release = (): void => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  const fs = { list: async (path: string) => { await held; return await host.fs.list(path); } };
  const layout = { projectFolder: "" };
  const show = async (collapseRequests: number): Promise<void> => {
    await act(() => { render(createElement(CommandScope, { commands, children: createElement(GameView, { fs, layout, collapseRequests, onOpen: () => {} }) }), el); });
  };
  await show(0);
  await show(1);
  release();
  await settle();
  const toggles = [...el.querySelectorAll(".tkr-game-group-toggle")];
  ok(toggles.length > 1);
  ok(toggles.every((toggle) => toggle.getAttribute("aria-expanded") === "false"));
  await act(() => { render(null, el); });
});

test("the navigator switches between Game and Files, keeping each one's state, and the New and application menus run their commands", async () => {
  let newBoards = 0;
  const s = await setup(["folderWrite", "openExternal"], FILES, { navigator: true, onNewBoard: () => { newBoards += 1; } });
  const navigator = s.el.querySelector<HTMLElement>("#tkr-panel-group-navigator")!;
  ok(navigator !== null, "Game and Files share one place in the dock");
  const tab = (name: string): HTMLButtonElement => [...navigator.querySelectorAll<HTMLButtonElement>(".tkr-panel-group-tab")].find((node) => node.textContent === name)!;
  equal(tab("Game").getAttribute("aria-pressed"), "true");
  equal(s.el.querySelector<HTMLElement>("#tkr-panel-files")!.hidden, true, "Files is put away, not removed");

  await click(tab("Files"));
  equal(tab("Files").getAttribute("aria-pressed"), "true");
  equal(s.el.querySelector<HTMLElement>("#tkr-panel-game")!.hidden, true);
  await click(row(s.el, "Boards"));
  await key(row(s.el, "Boards"), "ArrowRight");
  await click(row(s.el, "village.brd"));
  await click(tab("Game"));
  await click(tab("Files"));
  equal(row(s.el, "village.brd").getAttribute("aria-selected"), "true", "switching back keeps the open folder and the selection");
  deepEqual(s.layout.save().panels.filter((panel) => panel.visible).map((panel) => panel.id).filter((id) => id !== "tileset"), ["files"], "the choice is part of the saved layout");

  await click(navigator.querySelector<HTMLButtonElement>('.tkr-navigator-new > button[aria-label="New"]')!);
  const items = [...s.el.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="New"] [role="menuitem"]')];
  deepEqual(items.map((item) => item.querySelector("span")?.textContent), ["New Board…", "New Animation…", "New Program…", "New Font…", "New Animated Tile…"]);
  equal(items[1]!.disabled, false, "disabled menu items stay in the menu's keyboard navigation");
  equal(items[1]!.getAttribute("aria-disabled"), "true", "an action this host does not offer is exposed as disabled");
  match(items[1]!.title, /cannot create animations/);
  await click(items[0]!);
  equal(newBoards, 1);
  equal(s.el.querySelector('[role="menu"][aria-label="New"]'), null, "running an item closes the menu");

  equal(s.el.querySelector(".tkr-project-menu"), null, "the project's actions live in the application menu, not a header button of their own");
  match(button(s.el, "Application menu").title, /^Example · Application menu$/, "the application menu names the open project");
  await menuItem(s.el, "Application menu", "Package Game…");
  ok(s.el.querySelector('dialog.tkr-package-dialog [role="group"][aria-label="Package game"]') !== null, "Package game opens in a dialog");
});

test("package progress says it checks unsaved work instead of claiming a save", async () => {
  type PackageOutcome = Awaited<ReturnType<NonNullable<ShellProps["onPackage"]>>>;
  let release!: (outcome: PackageOutcome) => void;
  const pending = new Promise<PackageOutcome>((resolve) => { release = resolve; });
  const s = await setup(["folderWrite", "openExternal"], FILES, { onPackage: () => pending });
  await menuItem(s.el, "Application menu", "Package Game…");
  const version = s.el.querySelector<HTMLInputElement>('input[type="text"][maxlength="128"]')!;
  await act(() => { version.value = "1.0.0"; version.dispatchEvent(new Event("input", { bubbles: true })); });
  await click(button(s.el, "Prepare package"));
  await settle();
  const status = s.el.querySelector(".tkr-files-package-status")?.textContent ?? "";
  match(status, /Checking saved files/);
  ok(!/Saving/.test(status), "the progress message does not claim to save");
  release({ ok: false, message: "refused for the test" });
  await settle();
  match(s.el.querySelector(".tkr-files-package-status")?.textContent ?? "", /refused for the test/);
});

for (const readsLinks of [false, true]) {
  test(`the package review ${readsLinks ? "does not mention links where the host reports them" : "warns of links the host cannot see"} (#5303)`, async () => {
    const s = await setup(["folderWrite", "openExternal"], FILES, { readsLinks });
    await menuItem(s.el, "Application menu", "Package Game…");
    const version = s.el.querySelector<HTMLInputElement>('input[type="text"][maxlength="128"]')!;
    await act(() => { version.value = "1.0.0"; version.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(button(s.el, "Prepare package"));
    await settle();
    const review = s.el.querySelector(".tkr-files-package-result")?.textContent ?? "";
    match(review, /Check every file/);
    equal(review.includes("May include links"), !readsLinks);
  });
}

test("reopening Package Game cannot review the previous main's pending archive", async () => {
  type Outcome = Awaited<ReturnType<NonNullable<ShellProps["onPackage"]>>>;
  let release!: (outcome: Outcome) => void;
  const pending = new Promise<Outcome>((resolve) => { release = resolve; });
  const s = await setup(["folderWrite", "openExternal"], { ...FILES, "Main/second.gam": exampleMain(9) }, { onPackage: () => pending });
  await menuItem(s.el, "Application menu", "Package Game…");
  const dialog = s.el.querySelector<HTMLDialogElement>("dialog.tkr-package-dialog")!;
  const version = dialog.querySelector<HTMLInputElement>('input[maxlength="128"]')!;
  await act(() => { version.value = "1.0.0"; version.dispatchEvent(new Event("input", { bubbles: true })); });
  await click(button(s.el, "Prepare package"));
  await act(() => { dialog.dispatchEvent(new Event("cancel", { cancelable: true })); });
  await menuItem(s.el, "Application menu", "Package Game…");
  const main = dialog.querySelector<HTMLSelectElement>("select")!;
  await act(() => { main.value = "Main/second.gam"; main.dispatchEvent(new Event("change", { bubbles: true })); });

  release({ ok: true, prepared: {
    package: { fileName: "stale.tpk", bytes: new Uint8Array() },
    descriptor: { fileName: "stale.tpk.json", bytes: new Uint8Array() },
    includedFiles: ["Main/example.gam"],
    excludedFiles: [],
  } });
  await settle();
  equal(main.value, "Main/second.gam");
  ok(dialog.querySelector(".tkr-files-package-result") === null, "the prior archive cannot be reviewed or downloaded");
});

test("a second prepare started while the first is running is the only one that can be reviewed (#5272)", async () => {
  type Outcome = Awaited<ReturnType<NonNullable<ShellProps["onPackage"]>>>;
  const releases: ((outcome: Outcome) => void)[] = [];
  const s = await setup(["folderWrite", "openExternal"], FILES, { onPackage: () => new Promise<Outcome>((resolve) => { releases.push(resolve); }) });
  await menuItem(s.el, "Application menu", "Package Game…");
  const dialog = s.el.querySelector<HTMLDialogElement>("dialog.tkr-package-dialog")!;
  const version = dialog.querySelector<HTMLInputElement>('input[maxlength="128"]')!;
  await act(() => { version.value = "1.0.0"; version.dispatchEvent(new Event("input", { bubbles: true })); });
  await click(button(s.el, "Prepare package"));
  await act(() => { dialog.dispatchEvent(new Event("cancel", { cancelable: true })); });
  await menuItem(s.el, "Application menu", "Package Game…");
  await settle();
  await click(button(s.el, "Prepare package"));
  equal(releases.length, 2);
  const prepared = (name: string): Outcome => ({ ok: true, prepared: {
    package: { fileName: name, bytes: new Uint8Array() }, descriptor: { fileName: `${name}.json`, bytes: new Uint8Array() }, includedFiles: ["Main/example.gam"], excludedFiles: [],
  } });
  releases[0]!(prepared("first.tpk"));
  await settle();
  ok(dialog.querySelector(".tkr-files-package-result") === null, "the first result is ignored");
  ok(button(s.el, "Working…").disabled, "the second prepare is still running");
  releases[1]!(prepared("second.tpk"));
  await settle();
  match(dialog.querySelector(".tkr-files-package-result")?.textContent ?? "", /second\.tpk/);
});

test("package preflight withholds review for a settings title the file cannot store and resumes after revert", async () => {
  const s = await setup(["folderWrite", "openExternal"], {
    ...FILES,
    "Prg/start.prg": new TextEncoder().encode("wait()\n"),
    "Chrs/ada.tem": exampleCharacter(),
  }, { useRealPackagePreflight: true });
  await click(row(s.el, "Main"));
  await key(row(s.el, "Main"), "ArrowRight");
  await click(row(s.el, "example.gam"));
  await key(row(s.el, "example.gam"), "Enter");
  await settle();
  const settings = s.editorSlot()!;
  const mainDocument = asMainDocument(s.opened.find((candidate) => candidate.kind === "main")!);
  const pendingEdits = s.workspace.pendingEdits(mainDocument);
  const settingsView = mount(settings, { nativeRegionBrushAuthoring: null,
    document: mainDocument,
    services: s.host,
    pendingEdits,
  });
  shellDisposers.push(() => settingsView.dispose());
  const title = settings.querySelector<HTMLInputElement>('input[id$="-gameTitle"]')!;
  await act(() => {
    // Typed text goes into the document when settled; a title the file cannot store stays in the field instead.
    title.focus();
    title.value = "日本語";
    title.dispatchEvent(new Event("input", { bubbles: true }));
  });
  equal((await pendingEdits.settle("guard")).ok, false, "a save guard refuses while a setting holds a value the file cannot store");

  await menuItem(s.el, "Application menu", "Package Game…");
  const version = s.el.querySelector<HTMLInputElement>('input[type="text"][maxlength="128"]')!;
  await act(() => { version.value = "1.2.3"; version.dispatchEvent(new Event("input", { bubbles: true })); });
  await click(button(s.el, "Prepare package"));
  await settle();
  match(s.el.querySelector(".tkr-files-package-status")?.textContent ?? "", /editor still holds edits/);
  equal(s.el.querySelector(".tkr-files-package-result"), null, "no inventory or approval is offered");
  equal(title.value, "日本語", "refused preflight leaves the value in its field");
  equal(mainDocument.getSnapshot().dirty, false, "the settings draft was not applied to the document");
  deepEqual(s.packageCalls, [], "the rejected preflight never offers a prepared package");

  s.host.answerQuestions("cancel", "revert");
  await act(async () => {
    deepEqual(await s.workspace.revert(mainDocument), { ok: false, reason: "cancelled" });
  });
  equal(title.value, "日本語", "cancelling Revert leaves the draft");
  await act(async () => { equal((await s.workspace.revert(mainDocument)).ok, true); });
  equal(title.value, "Example Game", "confirmed Revert drops the draft and leaves the saved title");
  await click(button(s.el, "Prepare package"));
  await settle();
  equal(s.el.querySelector(".tkr-files-package-result") === null, false, "discarded draft permits a fresh inventory review");
  deepEqual(s.packageCalls, ["Main/example.gam@1.2.3"]);
});

test("package preflight displays its inventory and requires review before any download, and never writes into the project", async () => {
  const s = await setup();
  await menuItem(s.el, "Application menu", "Package Game…");
  await settle();
  const version = s.el.querySelector<HTMLInputElement>('input[type="text"][maxlength="128"]');
  ok(version);
  await act(() => { version.value = "1.2.3"; version.dispatchEvent(new Event("input", { bubbles: true })); });
  await click(button(s.el, "Prepare package"));
  await settle();
  deepEqual(s.packageCalls, ["Main/example.gam@1.2.3"]);
  deepEqual(s.downloadCalls, []);
  equal(
    [...s.el.querySelectorAll("button")].some((candidate) => /Save package and descriptor/.test(candidate.textContent ?? "")),
    false,
    "the page never offers to write the package into the project folder",
  );
  const downloadPackage = button(s.el, "Download game.tpk");
  const downloadDescriptor = button(s.el, "Download game.tpk.json");
  equal(downloadPackage.disabled, true, "downloads wait for explicit inventory review");
  equal(downloadDescriptor.disabled, true, "downloads wait for explicit inventory review");
  const details = s.el.querySelector(".tkr-files-package-result details");
  match(s.el.textContent ?? "", /Game package: game\.tpk\s*Install descriptor: game\.tpk\.json/);
  match(s.el.textContent ?? "", /Saved files only/);
  ok(details);
  await click(details.querySelector("summary")!);
  match(details.textContent ?? "", /Main\/example\.gam/);
  match(details.textContent ?? "", /Saved\/save\.sav/);
  const reviewed = s.el.querySelector<HTMLInputElement>('input[type="checkbox"]');
  ok(reviewed);
  await act(() => { reviewed.checked = true; reviewed.dispatchEvent(new Event("change", { bubbles: true })); });
  await click(downloadPackage);
  deepEqual(s.downloadCalls, ["game.tpk"]);
  match(s.el.querySelector('[role="status"]')?.textContent ?? "", /Download started: game\.tpk/);
  await click(downloadDescriptor);
  deepEqual(s.downloadCalls, ["game.tpk", "game.tpk.json"]);
  match(s.el.querySelector('[role="status"]')?.textContent ?? "", /Download started: game\.tpk\.json/);
});
test("changing the release version invalidates the prepared inventory and its confirmation", async () => {
  const s = await setup();
  await menuItem(s.el, "Application menu", "Package Game…");
  const version = s.el.querySelector<HTMLInputElement>('input[type="text"][maxlength="128"]')!;
  await act(() => { version.value = "1.2.3"; version.dispatchEvent(new Event("input", { bubbles: true })); });
  await click(button(s.el, "Prepare package"));
  equal(s.el.querySelector(".tkr-files-package-result")?.textContent?.includes("game.tpk"), true);
  await act(() => { version.value = "2.0.0"; version.dispatchEvent(new Event("input", { bubbles: true })); });
  equal(s.el.querySelector(".tkr-files-package-result"), null);
  match(s.el.querySelector(".tkr-files-package-status")?.textContent ?? "", /Prepare again/);
});

test("preparing the package again clears the earlier inventory approval", async () => {
  const s = await setup();
  await menuItem(s.el, "Application menu", "Package Game…");
  const version = s.el.querySelector<HTMLInputElement>('input[type="text"][maxlength="128"]')!;
  await act(() => { version.value = "1.2.3"; version.dispatchEvent(new Event("input", { bubbles: true })); });
  await click(button(s.el, "Prepare package"));
  await settle();
  const reviewed = s.el.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  await act(() => { reviewed.checked = true; reviewed.dispatchEvent(new Event("change", { bubbles: true })); });
  equal(button(s.el, "Download game.tpk").disabled, false);
  await click(button(s.el, "Prepare package"));
  await settle();
  deepEqual(s.packageCalls, ["Main/example.gam@1.2.3", "Main/example.gam@1.2.3"]);
  equal(s.el.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked, false, "the earlier approval is cleared");
  equal(button(s.el, "Download game.tpk").disabled, true, "downloads wait for a fresh review");
  equal([...s.el.querySelectorAll("button")].some((candidate) => candidate.textContent === "Build setup ZIP" && !candidate.hasAttribute("disabled")), false, "the setup build also waits for a fresh review");
});

test("package release version remains visible and actionable after closing and reopening the panel", async () => {
  const s = await setup();
  await menuItem(s.el, "Application menu", "Package Game…");
  const version = s.el.querySelector<HTMLInputElement>('input[type="text"][maxlength="128"]')!;
  await act(() => { version.value = "2.3.4"; version.dispatchEvent(new Event("input", { bubbles: true })); });
  await click(button(s.el, "Close"));
  // The dialog closes but stays mounted, so what was typed survives (story 11.30). Compare booleans, not elements: a
  // failing comparison would print the whole DOM graph.
  equal(s.el.querySelector<HTMLDialogElement>("dialog.tkr-package-dialog")?.open, false, "Close closes the dialog");
  await menuItem(s.el, "Application menu", "Package Game…");
  equal(s.el.querySelector<HTMLDialogElement>("dialog.tkr-package-dialog")?.open, true, "the application menu opens it again");
  const reopened = s.el.querySelector<HTMLInputElement>('input[type="text"][maxlength="128"]')!;
  equal(reopened.value, "2.3.4");
  equal(button(s.el, "Prepare package").disabled, false);
});



test("the shell writes no style attribute and no inline handler attribute (strict CSP, ADR 0025 decision 6)", async () => {
  const s = await setup();
  await act(() => { s.layout.show("game"); });
  await settle();
  await click(row(s.el, "Boards"));
  for (const node of [s.el, ...s.el.querySelectorAll("*")]) {
    for (const name of node.getAttributeNames()) {
      notEqual(name, "style", `<${node.tagName.toLowerCase()}> has a style attribute`);
      ok(!name.startsWith("on"), `<${node.tagName.toLowerCase()}> has the handler attribute ${name}`);
    }
  }
});

function pickerSetup(host: MemoryPlatformServices, extensions: readonly string[] = [".png"]) {
  const picker = createAssetPicker({ services: host, layout: { projectFolder: "" }, kind: "bitmaps", extensions, field: "the hero's picture" });
  const el = document.createElement("div");
  document.body.replaceChildren(el);
  const done: { chosen: boolean; reference?: string }[] = [];
  void act(() => { mountAssetPicker(el, { picker, title: "Picture", onDone: (outcome) => { done.push(outcome); } }); });
  return { picker, el, done };
}

test("the picker lists the folder and its folders, confirms before it chooses, and Escape leaves the field as it was", async () => {
  const host = createMemoryPlatformServices({ files: { "Bitmap/a.png": new Uint8Array([1]), "Bitmap/sub/b.png": new Uint8Array([2]), "Bitmap/x.txt": new Uint8Array([3]) } });
  const { el, done, picker } = pickerSetup(host);
  await settle();
  const options = [...el.querySelectorAll('[role="option"]')].map((node) => node.textContent);
  deepEqual(options, ["a.png", "sub\\b.png"]);
  equal(el.querySelectorAll('[role="option"][tabindex="0"]').length, 1);
  await key(el.querySelector('[role="option"]')!, "ArrowDown");
  equal(document.activeElement?.textContent, "sub\\b.png");
  equal(picker.getSnapshot().selected, "sub\\b.png");
  equal(button(el, "Use sub\\b.png…").disabled, false);
  host.answerQuestions("cancel");
  await click(button(el, "Use sub\\b.png…"));
  deepEqual(done, [], "cancelling the confirmation chooses nothing and leaves the picker open");
  host.answerQuestions("use");
  await key(document.activeElement ?? el, "Enter");
  deepEqual(done, [{ chosen: true, reference: "sub\\b.png", layout: { projectFolder: "" } }]);

  const second = pickerSetup(createMemoryPlatformServices({ files: { "Bitmap/a.png": new Uint8Array([1]) } }));
  await settle();
  await key(second.el.querySelector("section")!, "Escape");
  deepEqual(second.done, [{ chosen: false }], "Escape closes without choosing");
});

test("the picker takes the keyboard when it opens and keeps Tab and Shift+Tab inside (#5264)", async () => {
  const press = async (shiftKey: boolean): Promise<boolean> => {
    const event = new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true });
    await act(() => { document.activeElement!.dispatchEvent(event); });
    return event.defaultPrevented;
  };
  const { el } = pickerSetup(createMemoryPlatformServices({ files: { "Bitmap/a.png": new Uint8Array([1]), "Bitmap/b.png": new Uint8Array([2]) } }));
  equal(document.activeElement?.getAttribute("role"), "listbox", "focus is in the dialog while the folder is read");
  await settle();
  equal(document.activeElement?.textContent, "a.png", "then on the list's current file");
  equal(await press(true), true, "Shift+Tab before the first control wraps");
  equal(document.activeElement, button(el, "Cancel"));
  equal(await press(false), true, "Tab after the last control wraps");
  equal(document.activeElement?.textContent, "a.png");
  equal(await press(false), false, "between the ends the browser moves focus itself");

  const empty = pickerSetup(createMemoryPlatformServices({}));
  await settle();
  equal(document.activeElement, button(empty.el, "Cancel"), "an empty folder still leaves the keyboard in the dialog");
});

test("the picker copies a file in from outside after agreement, or explains why this host cannot", async () => {
  const host = createMemoryPlatformServices({ capabilities: ["folderWrite", "pickFile"] });
  const { el, done } = pickerSetup(host);
  await settle();
  match(el.querySelector(".tkr-picker-empty")?.textContent ?? "", /no matching files/);
  host.answerFilePicks({ name: "hero.png", bytes: new Uint8Array([9, 9]) });
  host.answerQuestions("copy");
  const subfolder = el.querySelector<HTMLInputElement>('input[type="text"]')!;
  await act(() => { subfolder.value = "people"; subfolder.dispatchEvent(new Event("input", { bubbles: true })); });
  await click(button(el, "Choose a file from outside the project…"));
  deepEqual(done, [{ chosen: true, reference: "people\\hero.png", layout: { projectFolder: "" } }]);
  deepEqual(host.bytesOf("Bitmap/people/hero.png"), new Uint8Array([9, 9]));

  const none = createMemoryPlatformServices({ capabilities: ["folderWrite"] });
  const closed = pickerSetup(none);
  await settle();
  const outside = button(closed.el, "Choose a file from outside the project…");
  equal(outside.disabled, true);
  match(closed.el.querySelector(".tkr-picker-host-note")?.textContent ?? "", /cannot choose a file from outside the project/);
  equal(outside.getAttribute("aria-describedby"), closed.el.querySelector(".tkr-picker-host-note")?.id, "the button points at the explanation");
});

test("the picker's Play this sound command auditions the selected compressed file and stops it (14.16)", async () => {
  const host = createMemoryPlatformServices({ files: { "Media/song.opus": new Uint8Array([79, 112, 117, 115]) } });
  const picker = createAssetPicker({ services: { fs: host.fs, dialogs: host.dialogs, capabilities: host.capabilities }, layout: { projectFolder: "" }, kind: "media", extensions: [".opus"], content: "audio", field: "the background music" });
  const el = document.createElement("div");
  document.body.replaceChildren(el);
  const previews: string[] = [];
  let stops = 0;
  void act(() => {
    mountAssetPicker(el, {
      picker,
      title: "Background music",
      onDone: () => {},
      previewAudio: async (path) => {
        previews.push(path);
        return { ok: true, stop: async () => { stops += 1; } };
      },
    });
  });
  await settle();
  await click(el.querySelector('[role="option"]')!);
  await click(button(el, "Play song.opus"));
  deepEqual(previews, ["Media/song.opus"], "the compressed selection is the file the host auditions");
  await click(button(el, "Stop"));
  equal(stops, 1, "Stop ends the picker's own preview");
});

test("replacing context sources keeps a retained source's overlapping command after it updates", async () => {
  const runs: string[] = [];
  const source = (label: string): { registry: CommandRegistry; unregister: () => void } => {
    const registry = createCommandRegistry();
    const unregister = registry.register({
      id: "view.show.game",
      label,
      description: `Shows Game from ${label}.`,
      category: "View",
      run: () => { runs.push(label); },
    });
    return { registry, unregister };
  };
  const a = source("A Game");
  const b = source("B Game");
  const c = source("C Game");
  const host = createMemoryPlatformServices({ files: FILES });
  const layout = createLayoutModel(DEFAULT_WORKBENCH_PANELS);
  const el = document.createElement("div");
  document.body.append(el);
  const props: Omit<CommandPaletteProps, "contextCommands"> = {
    layout,
    fs: host.fs,
    projectLayout: { projectFolder: "" },
    onOpenPath: () => {},
  };
  const renderBar = async (sources: readonly CommandRegistry[]): Promise<void> => {
    await act(() => { render(createElement(WorkbenchCommandBar, { ...props, contextCommands: sources }), el); });
    await settle();
  };
  shellDisposers.push(() => { render(null, el); el.remove(); });
  await renderBar([a.registry, b.registry]);
  const paletteButton = button(el, "Command palette");
  await click(paletteButton);
  const search = el.querySelector<HTMLInputElement>(".tkr-command-palette-input")!;
  await act(() => {
    search.value = "> B Game";
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
  ok(el.querySelector('[role="option"]')?.textContent?.includes("B Game"), "the later source initially wins");
  await renderBar([a.registry, c.registry]);
  await act(() => { a.unregister(); });
  await settle();
  await act(() => {
    search.value = "> C Game";
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
  const retained = el.querySelector<HTMLElement>('[role="option"]');
  ok(retained?.textContent?.includes("C Game"), "the replaced source remains the winner after A drops the overlapping ID");
  await click(retained!.querySelector("button")!);
  deepEqual(runs, ["C Game"], "the retained replacement command is the one that executes");
});

test("reordering context sources changes the palette command winner", async () => {
  const runs: string[] = [];
  const source = (label: string): ReturnType<typeof createCommandRegistry> => {
    const registry = createCommandRegistry();
    registry.register({
      id: "view.show.game",
      label,
      description: `Shows Game from ${label}.`,
      category: "View",
      run: () => { runs.push(label); },
    });
    return registry;
  };
  const a = source("First context owner");
  const b = source("Second context owner");
  const host = createMemoryPlatformServices({ files: FILES });
  const layout = createLayoutModel(DEFAULT_WORKBENCH_PANELS);
  const el = document.createElement("div");
  document.body.append(el);
  const props: Omit<CommandPaletteProps, "contextCommands"> = {
    layout,
    fs: host.fs,
    projectLayout: { projectFolder: "" },
    onOpenPath: () => {},
  };
  const renderBar = async (sources: readonly CommandRegistry[]): Promise<void> => {
    await act(() => { render(createElement(WorkbenchCommandBar, { ...props, contextCommands: sources }), el); });
    await settle();
  };
  shellDisposers.push(() => { render(null, el); el.remove(); });
  await renderBar([a, b]);
  await click(button(el, "Command palette"));
  const search = el.querySelector<HTMLInputElement>(".tkr-command-palette-input")!;
  await act(() => {
    search.value = "> Second context owner";
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
  ok(el.querySelector('[role="option"]')?.textContent?.includes("Second context owner"), "B wins while it is the last source");
  await renderBar([b, a]);
  await act(() => {
    search.value = "> First context owner";
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
  const reordered = el.querySelector<HTMLElement>('[role="option"]');
  ok(reordered?.textContent?.includes("First context owner"), "reordering makes A the command owner");
  await click(reordered!.querySelector("button")!);
  deepEqual(runs, ["First context owner"], "the reordered winner is the command that executes");
});
test("updating one context command preserves an unrelated native-menu command", async () => {
  const host = createMemoryPlatformServices({ files: FILES });
  const registry = createCommandRegistry();
  const source = createCommandRegistry();
  let closeRuns = 0;
  source.register({
    id: "file.close",
    label: "Close project",
    description: "Closes the active project.",
    category: "File",
    run: () => { closeRuns += 1; },
  });
  source.register({
    id: "file.reopenProject",
    label: "Reopen project",
    description: "Reopens a recent project.",
    category: "File",
    run: () => {},
  });
  const snapshots: Array<{ readonly revision: number; readonly commands: readonly { readonly id: string }[] }> = [];
  let invokeNativeCommand: ((invocation: { readonly id: string; readonly revision: number }) => void) | null = null;
  const nativeMenu: NonNullable<CommandPaletteProps["nativeMenu"]> = {
    publish: (snapshot) => { snapshots.push(snapshot); },
    onCommand: (listener) => {
      invokeNativeCommand = listener;
      return () => { invokeNativeCommand = null; };
    },
  };
  const layout = createLayoutModel(DEFAULT_WORKBENCH_PANELS);
  const el = document.createElement("div");
  document.body.append(el);
  const props: CommandPaletteProps = {
    layout,
    fs: host.fs,
    projectLayout: { projectFolder: "" },
    onOpenPath: () => {},
    commands: registry,
    contextCommands: source,
    nativeMenu,
  };
  shellDisposers.push(() => { render(null, el); el.remove(); });
  await act(() => { render(createElement(WorkbenchCommandBar, props), el); });
  await settle();
  const beforeUpdate = snapshots.at(-1);
  ok(beforeUpdate?.commands.some(({ id }) => id === "file.close"), "the initial native menu publishes Close");
  source.register({
    id: "file.reopenProject",
    label: "Reopen selected project",
    description: "Reopens the selected recent project.",
    category: "File",
    run: () => {},
  });
  await settle();
  ok(snapshots.at(-1)!.revision > beforeUpdate!.revision, "the unrelated command update publishes a newer native menu");
  await act(() => { invokeNativeCommand?.({ id: "file.close", revision: beforeUpdate!.revision }); });
  equal(closeRuns, 1, "a still-current Close command executes from its older published menu");
});



// #5263: the bar rebuilds its own registry when the host passes new commands, as opening a project does.
test("a native menu click published before the bar rebuilt its registry still runs a context command", async () => {
  const host = createMemoryPlatformServices({ files: FILES });
  const source = createCommandRegistry();
  const runs: string[] = [];
  const about = { id: "help.about", label: "About", category: "Help" as const, run: () => { runs.push("about"); } };
  source.register(about);
  const revisions: number[] = [];
  let invoke: ((invocation: { readonly id: string; readonly revision: number }) => void) | null = null;
  const nativeMenu: NonNullable<CommandPaletteProps["nativeMenu"]> = {
    publish: (snapshot) => { if (snapshot.commands.some(({ id }) => id === "help.about")) revisions.push(snapshot.revision); },
    onCommand: (listener) => { invoke = listener; return () => { invoke = null; }; },
  };
  const el = document.createElement("div");
  document.body.append(el);
  shellDisposers.push(() => { render(null, el); el.remove(); });
  const props: CommandPaletteProps = { layout: createLayoutModel(DEFAULT_WORKBENCH_PANELS), fs: host.fs,
    projectLayout: { projectFolder: "" }, onOpenPath: () => {}, contextCommands: source, nativeMenu };
  await act(() => { render(createElement(WorkbenchCommandBar, { ...props, extraCommands: [] }), el); });
  await settle();
  const before = revisions.at(-1)!;
  await act(() => { render(createElement(WorkbenchCommandBar, { ...props, extraCommands: [] }), el); });
  await settle();
  ok(revisions.at(-1)! > before, "the rebuilt registry publishes a newer native menu");
  await act(() => { invoke!({ id: "help.about", revision: before }); });
  deepEqual(runs, ["about"]);

  source.register({ ...about, run: () => { runs.push("replaced"); } });
  await settle();
  await act(() => { invoke!({ id: "help.about", revision: before }); });
  deepEqual(runs, ["about"], "a command its source replaced is still refused");
});

test("a native menu click published before the bar rebuilt its registry still runs the bar's own command, unless its target changed (#5419)", async () => {
  const host = createMemoryPlatformServices({ files: FILES });
  const layout = createLayoutModel(DEFAULT_WORKBENCH_PANELS);
  const revisions: number[] = [];
  let invoke: ((invocation: { readonly id: string; readonly revision: number }) => void) | null = null;
  const nativeMenu: NonNullable<CommandPaletteProps["nativeMenu"]> = {
    publish: (snapshot) => { revisions.push(snapshot.revision); },
    onCommand: (listener) => { invoke = listener; return () => { invoke = null; }; },
  };
  const el = document.createElement("div");
  document.body.append(el);
  shellDisposers.push(() => { render(null, el); el.remove(); });
  const tileset: string[] = [];
  const first = (): void => { tileset.push("first"); };
  const show = async (onToggleTileset: () => void): Promise<number> => {
    await act(() => { render(createElement(WorkbenchCommandBar, { layout, fs: host.fs, projectLayout: { projectFolder: "" },
      onOpenPath: () => {}, nativeMenu, extraCommands: [], onToggleTileset }), el); });
    await settle();
    return revisions.at(-1)!;
  };
  const click = async (id: string, revision: number): Promise<void> => { await act(() => { invoke!({ id, revision }); }); };
  const visible = (): boolean => layout.getPanels().find((panel) => panel.id === "files")!.visible;

  const before = await show(first);
  ok(await show(first) > before, "the rebuilt registry publishes a newer native menu");
  const files = visible();
  await click("view.toggle.files", before);
  equal(visible(), !files, "a View toggle runs");
  await click("view.toggle.tileset", before);
  deepEqual(tileset, ["first"]);

  await show(() => { tileset.push("second"); });
  await click("view.toggle.tileset", before);
  deepEqual(tileset, ["first"], "a toggle whose target changed is refused");
  await click("help.shortcuts", before);
  ok(el.querySelector(".tkr-command-palette-input"), "Command Shortcuts opens the palette");
});

test("the native Help menu's About links work while About is open, and nothing else does (#5154)", async () => {
  const runs: string[] = [];
  const registry = createCommandRegistry();
  for (const id of ["help.about.openProjectLicense", "file.close"]) {
    registry.register({ id, label: id, description: `Runs ${id}.`, category: "Help", run: () => { runs.push(id); } });
  }
  let revision = 0;
  let invoke: ((invocation: { readonly id: string; readonly revision: number }) => void) | null = null;
  const nativeMenu: NonNullable<CommandPaletteProps["nativeMenu"]> = {
    publish: (snapshot) => { revision = snapshot.revision; },
    onCommand: (listener) => { invoke = listener; return () => { invoke = null; }; },
  };
  const el = document.createElement("div");
  const dialog = document.createElement("dialog");
  document.body.append(el, dialog);
  shellDisposers.push(() => { render(null, el); el.remove(); dialog.remove(); });
  await act(() => { render(createElement(WorkbenchCommandBar, { layout: createLayoutModel(DEFAULT_WORKBENCH_PANELS), fs: createMemoryPlatformServices({ files: FILES }).fs,
    projectLayout: { projectFolder: "" }, onOpenPath: () => {}, commands: registry, nativeMenu }), el); });
  await settle();
  const both = (): string[] => {
    runs.length = 0;
    for (const id of ["help.about.openProjectLicense", "file.close"]) invoke!({ id, revision });
    return [...runs];
  };
  deepEqual(both(), ["help.about.openProjectLicense", "file.close"]);
  dialog.className = "tkr-help-document tkr-about";
  dialog.setAttribute("open", "");
  deepEqual(both(), ["help.about.openProjectLicense"], "over About");
  dialog.className = "tkr-help-document";
  deepEqual(both(), [], "over another dialog");
});

test("removing an overlapping context command keeps the project command in the palette", async () => {
  const contextCommands = createCommandRegistry();
  const unregisterContextOverride = contextCommands.register({
    id: "view.show.game",
    label: "Show Context Game",
    description: "Overrides the project command while the host contributes this context.",
    category: "View",
    run: () => {},
  });
  const s = await setup(undefined, undefined, { contextCommands });
  const paletteButton = button(s.el, "Command palette");
  await click(paletteButton);
  const search = s.el.querySelector<HTMLInputElement>(".tkr-command-palette-input")!;
  await act(() => {
    search.value = "> Show Context Game";
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
  ok(s.el.querySelector('[role="option"]')?.textContent?.includes("Show Context Game"), "the context command initially overrides the project command");

  await act(() => { unregisterContextOverride(); });
  await act(() => {
    search.value = "> Show Game in Navigator";
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
  const projectCommand = s.el.querySelector<HTMLElement>('[role="option"]');
  ok(projectCommand?.textContent?.includes("Show Game in Navigator"), "removing an overlapping context command leaves the project command available");
  await click(projectCommand!.querySelector("button")!);
  ok(s.layout.getPanels().find((panel) => panel.id === "game")?.visible, "the retained project command still opens Game");
});

test("the application menu, command palette, collapsible Game accordion, and EmptyExplorerView work via keyboard and pointer", async () => {
  const s = await setup();

  // Application Menu opens, navigates categories, and toggles Game accordion
  const appMenuBtn = button(s.el, "Application menu");
  equal(appMenuBtn.getAttribute("aria-expanded"), "false");
  await click(appMenuBtn);
  equal(appMenuBtn.getAttribute("aria-expanded"), "true");
  const viewCat = [...s.el.querySelectorAll<HTMLButtonElement>(".tkr-app-menu-category")].find((node) => node.textContent?.includes("View"))!;
  await click(viewCat);
  const toggleGameItem = [...s.el.querySelectorAll<HTMLButtonElement>(".tkr-app-menu-item")].find((node) => node.textContent?.includes("Toggle Game"))!;
  await click(toggleGameItem);
  ok(s.el.querySelector("#tkr-panel-game") !== null, "Application Menu -> View -> Toggle Game opens the Game panel");

  // Collapsible Game accordion sections toggle data-collapsed
  const boardsGroup = s.el.querySelector<HTMLElement>('#tkr-panel-game [role="group"][aria-label="Boards"]')!;
  const boardsToggle = boardsGroup.querySelector<HTMLButtonElement>(".tkr-game-group-toggle")!;
  equal(boardsGroup.getAttribute("data-collapsed"), "false");
  await click(boardsToggle);
  equal(boardsGroup.getAttribute("data-collapsed"), "true");
  await click(boardsToggle);
  equal(boardsGroup.getAttribute("data-collapsed"), "false");

  // Command palette opens, filters project files, and opens village.brd on Enter
  const paletteBtn = button(s.el, "Command palette");
  await click(paletteBtn);
  const searchInput = s.el.querySelector<HTMLInputElement>(".tkr-command-palette-input")!;
  ok(searchInput !== null);
  await act(() => {
    searchInput.value = "village.brd";
    searchInput.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
  const dialog = s.el.querySelector<HTMLElement>('[role="dialog"][aria-label="Command palette"]')!;
  await key(dialog, "Enter");
  ok(s.openPaths.includes("Boards/village.brd"), "Command palette opens matching project file on Enter");

  // The workspace Help menu exposes repository-owned authoring and release notes as safe, focus-returning documents.
  await click(appMenuBtn);
  const helpCat = [...s.el.querySelectorAll<HTMLButtonElement>(".tkr-app-menu-category")].find((node) => node.textContent?.includes("Help"))!;
  await click(helpCat);
  ok([...s.el.querySelectorAll(".tkr-app-menu-item")].some((node) => node.textContent?.includes("Open RPGCode Quick Reference")));
  await click(button(s.el, "Saving and external file changes"));
  const savingHelp = s.el.querySelector<HTMLDialogElement>("dialog.tkr-help-document")!;
  match(savingHelp.textContent ?? "", /When file watching is unavailable, external changes are checked when you save instead/);
  match(savingHelp.textContent ?? "", /comparison and write are separate operations/);
  await click(button(s.el, "Close help"));
  equal(document.activeElement, appMenuBtn);
  await click(appMenuBtn);
  await click([...s.el.querySelectorAll<HTMLButtonElement>(".tkr-app-menu-category")].find((node) => node.textContent?.includes("Help"))!);
  const manual = [...s.el.querySelectorAll<HTMLButtonElement>(".tkr-app-menu-item")].find((node) => node.textContent?.includes("authoring guide"))!;
  await click(manual);
  const helpDialog = s.el.querySelector<HTMLDialogElement>("dialog.tkr-help-document")!;
  ok(helpDialog.hasAttribute("open"));
  match(helpDialog.textContent ?? "", /RPGCode program authoring/);
  match(helpDialog.textContent ?? "", /same catalogue as hover/);
  await click(button(s.el, "Close help"));
  await settle();
  equal(document.activeElement, appMenuBtn, "closing help returns focus to the application menu");
  await click(appMenuBtn);
  await click([...s.el.querySelectorAll<HTMLButtonElement>(".tkr-app-menu-category")].find((node) => node.textContent?.includes("Help"))!);
  const whatsNew = [...s.el.querySelectorAll<HTMLButtonElement>(".tkr-app-menu-item")].find((node) => node.textContent?.includes("What's New"))!;
  await click(whatsNew);
  const whatsNewDialog = s.el.querySelector<HTMLDialogElement>("dialog.tkr-help-document")!;
  const releaseLink = whatsNewDialog.querySelector<HTMLAnchorElement>('a[href^="https://github.com/tk-reawakened/rpgtoolkit-reawakened/"]');
  ok(releaseLink !== null);
  equal(releaseLink?.getAttribute("rel"), "noopener noreferrer");
  await click(button(s.el, "Close help"));
  await settle();
  equal(document.activeElement, appMenuBtn, "closing What's New returns focus to the application menu");
  const field = document.createElement("input");
  field.setAttribute("aria-describedby", "contextual-field-help");
  const fieldRow = document.createElement("div");
  fieldRow.className = "tkr-pref";
  fieldRow.innerHTML = '<label class="tkr-pref-label" for="contextual-field">Editor theme</label><p id="contextual-field-help">Choose the editor colour theme. [bad](https://evil.example/)</p>';
  field.id = "contextual-field";
  fieldRow.append(field);
  s.el.append(fieldRow);
  field.focus();
  equal(document.activeElement, field, "the settings control receives focus");
  equal(field.closest(".tkr-pref"), fieldRow, "the input belongs to a preference field");
  equal(field.labels?.[0]?.textContent?.trim(), "Editor theme", "the preference field has a label");
  const f1 = new KeyboardEvent("keydown", { key: "F1", bubbles: true, cancelable: true });
  await act(() => { field.dispatchEvent(f1); });
  equal(f1.defaultPrevented, true, "F1 is captured before the host handles it");
  await settle();
  const fieldDialog = s.el.querySelector<HTMLDialogElement>("dialog.tkr-help-document")!;
  match(fieldDialog.textContent ?? "", /Editor theme/);
  match(fieldDialog.textContent ?? "", /Choose the editor colour theme/);
  const fieldSource = fieldDialog.querySelector<HTMLAnchorElement>('a[href^="https://github.com/tk-reawakened/rpgtoolkit-reawakened/"]');
  ok(fieldSource !== null);
  equal(fieldSource?.getAttribute("rel"), "noopener noreferrer");
  equal(fieldDialog.querySelector('a[href^="https://evil.example/"]'), null, "unapproved external destinations remain inert text");
  await click(button(s.el, "Close help"));
  await settle();
  equal(document.activeElement, field, "field help returns focus to the exact setting control");
  // A page opened from the menu after that returns to the menu, not to the field (#5309).
  for (const [label, text] of [["Drawing tiles", /The first press changes nothing; the second draws the shape/], ["Drawing a bitmap font", /bitmap font/i]] as const) {
    field.focus();
    await act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "F1", bubbles: true, cancelable: true })); });
    await settle();
    await click(button(s.el, "Close help"));
    await settle();
    await click(appMenuBtn);
    await click([...s.el.querySelectorAll<HTMLButtonElement>(".tkr-app-menu-category")].find((node) => node.textContent?.includes("Help"))!);
    await click(button(s.el, label));
    match(s.el.querySelector("dialog.tkr-help-document")!.textContent ?? "", text);
    await click(button(s.el, "Close help"));
    await settle();
    equal(document.activeElement?.getAttribute("aria-label"), appMenuBtn.getAttribute("aria-label"), `closing ${label} returns focus to the application menu`);
  }
  // EmptyExplorerView renders "No Game Opened" state and invokes open/reopen callbacks
  const emptyEl = document.createElement("div");
  document.body.append(emptyEl);
  let openedFolder = 0;
  let reopenedId = "";
  const handle = mountEmptyExplorer(emptyEl, {
    onOpenProject: () => { openedFolder += 1; },
    recentProjects: [{ id: "proj-1", name: "Demo Game" }],
    onReopenProject: (id) => { reopenedId = id; },
  });
  await settle();
  await click(button(emptyEl, "Open project folder"));
  equal(openedFolder, 1);
  await click(button(emptyEl, "Reopen project"));
  equal(reopenedId, "proj-1");
  handle.dispose();
});
test("the command palette restores focus to an SVG invoker on Escape", async () => {
  const s = await setup();
  const invoker = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  invoker.setAttribute("tabindex", "0");
  s.el.append(invoker);
  invoker.focus();
  await key(invoker, "P", { ctrlKey: true, shiftKey: true });
  const dialog = s.el.querySelector<HTMLElement>('[role="dialog"][aria-label="Command palette"]')!;
  ok(dialog, "the SVG keyboard invoker opens the palette");
  await key(dialog, "Escape");
  equal(document.activeElement === invoker, true, "Escape restores focus to the SVG invoker");
});


test("Ctrl+P opens file search, closes it again and returns the focus (#5266)", async () => {
  const s = await setup();
  const invoker = button(s.el, "Collapse left sidebar");
  invoker.focus();
  const palette = (): HTMLElement | null => s.el.querySelector('[role="dialog"][aria-label="Command palette"]');
  for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
    const press = new KeyboardEvent("keydown", { key: "p", bubbles: true, cancelable: true, ...modifier });
    await act(() => { invoker.dispatchEvent(press); });
    ok(palette() !== null, "Ctrl or Cmd with P opens the search");
    equal(press.defaultPrevented, true, "the browser's print dialog stays closed");
    const search = palette()!.querySelector("input")!;
    ok(document.activeElement === search);
    ok(palette()!.textContent!.includes("Boards/village.brd"), "and it lists the project's files");
    await key(search, "p", { ...modifier, repeat: true });
    ok(palette() !== null, "holding the keys does not make it flicker");
    await key(search, "p", modifier);
    equal(palette() === null, true, "the same keys close it");
    ok(document.activeElement === invoker, "and the focus goes back");
  }
  // A search for symbols or commands goes to the files instead of closing (#5306).
  for (const prefix of ["#", ">"]) {
    await key(invoker, "p", { ctrlKey: true });
    const search = palette()!.querySelector("input")!;
    await act(() => { search.value = `${prefix}x`; search.dispatchEvent(new Event("input", { bubbles: true })); });
    await key(search, "p", { ctrlKey: true });
    equal(palette()?.querySelector("input")?.value, "", prefix);
    ok(palette()!.textContent!.includes("Boards/village.brd"));
    await key(search, "p", { ctrlKey: true });
    equal(palette() === null, true);
    ok(document.activeElement === invoker);
  }
  await key(invoker, "p", { ctrlKey: true, altKey: true });
  equal(palette() === null, true, "AltGr combinations are typing, not shortcuts");
});

test("the hidden bottom drawer offers Output, shows session messages and clears them through its command", async () => {
  const host = createMemoryPlatformServices({ files: FILES });
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: host });
  const tree = createProjectTree({ services: host, workspace });
  const tabs = createTabs(workspace);
  const layout = createLayoutModel(DEFAULT_WORKBENCH_PANELS);
  const outputLog = createSessionMessageLog(() => 1234);
  outputLog.append({ text: "Opened Main/example.gam.", severity: "info", source: "Browser editor" });
  const el = document.createElement("div");
  document.body.append(el);
  await act(() => { const mounted = mountShell(el, { layout, tabs, tree, projectLayout: { projectFolder: "" }, fs: host.fs, workspace: Object.assign({}, workspace, { historyPanel: { files: host.fs } }), outputLog, onOpened: () => {}, onOpenPath: () => {}, onPackage: async () => ({ ok: false, message: "not used" }), onDownload: async () => ({ ok: true }), onEditorElement: () => {} }); shellDisposers.push(() => mounted.dispose()); });
  await settle();
  equal(el.querySelector(".tkr-dock-bottom"), null, "a collapsed bottom drawer leaves no strip behind");
  const toggle = el.querySelector<HTMLButtonElement>(".tkr-panel-toggles button[aria-label='Expand bottom panel']");
  ok(toggle !== null, "the header keeps a toggle for the hidden bottom drawer");
  equal(toggle!.getAttribute("aria-pressed"), "false");
  match(toggle!.title, /Output, History/, "the toggle names what the drawer holds");
  await act(() => toggle!.click());
  await settle();
  // The bottom drawer is one tabbed panel (TOOL-13): Output is its first tab here, and History is beside it.
  ok(layout.getPanels().find((panel) => panel.id === "output")?.visible === true);
  let output = el.querySelector<HTMLElement>("#tkr-panel-output [aria-label='Output messages']");
  ok(output?.textContent?.includes("Opened Main/example.gam."), "expanding the drawer shows Output's session messages");
  equal(output?.querySelector("li")?.getAttribute("data-severity"), "info");
  const outputSeparator = el.querySelector<HTMLElement>("[role='separator'][aria-label='Resize Output']");
  ok(outputSeparator !== null, "the panel uses the workbench's standard resizable edge");
  await key(outputSeparator!, "Enter");
  equal(el.querySelector(".tkr-dock-bottom"), null, "Enter on the edge folds the panel away");
  await act(() => el.querySelector<HTMLButtonElement>(".tkr-panel-toggles button[aria-label='Expand bottom panel']")!.click());
  await settle();
  ok(el.querySelector("#tkr-panel-output:not([hidden]) [aria-label='Output messages']") !== null, "expanding again returns to the tab shown last");
  const historyTab = el.querySelector<HTMLButtonElement>(".tkr-panel-group-tab[data-command='view.show.history']");
  ok(historyTab !== null, "History is a tab of the same panel");
  await act(() => historyTab!.click());
  await settle();
  ok(el.querySelector("#tkr-panel-history:not([hidden]) [aria-label='Document history']") !== null, "the History tab shows the existing History panel");
  ok(el.querySelector<HTMLElement>("#tkr-panel-output")?.hidden === true, "showing History puts Output away");
  await act(() => el.querySelector<HTMLButtonElement>(".tkr-panel-group-tab[data-command='view.show.output']")!.click());
  await settle();
  output = el.querySelector<HTMLElement>("#tkr-panel-output:not([hidden]) [aria-label='Output messages']");
  ok(output?.textContent?.includes("Opened Main/example.gam."), "the Output tab keeps the retained message");
  outputLog.append({ text: "A later save failed.", severity: "warning", source: "Browser editor" });
  await settle();
  output = el.querySelector<HTMLElement>("[aria-label='Output messages']");
  ok(output?.textContent?.includes("A later save failed."), "Output updates when a new session message arrives");
  equal(output?.querySelector("li:last-child")?.getAttribute("data-severity"), "warning");
  await act(() => button(el, "Clear output").click());
  await settle();
  output = el.querySelector<HTMLElement>("[aria-label='Output messages']");
  ok(output?.textContent?.includes("No messages yet."), "Clear output updates the visible panel");
  ok(!outputLog.getSnapshot().length, "Clear output empties this session's message log");
  ok(layout.getPanels().find((panel) => panel.id === "output")?.visible === true);
  const collapse = el.querySelector<HTMLButtonElement>(".tkr-panel-toggles button[aria-label='Collapse bottom panel']");
  equal(collapse?.getAttribute("aria-pressed"), "true");
  await act(() => collapse!.click());
  await settle();
  equal(el.querySelector(".tkr-dock-bottom"), null, "collapsing it again removes the drawer");
  workspace.dispose();
});

test("palette keyboard selection scrolls into view and announces the active result", async () => {
  const s = await setup();
  const slot = s.editorSlot()!;
  slot.innerHTML = `<div data-tkr-editor="Board">${Array.from({ length: 40 }, (_, i) => `<button>Action ${i}</button>`).join("")}</div>`;
  await settle();
  await click(button(s.el, "Command palette"));
  const input = s.el.querySelector<HTMLInputElement>('.tkr-command-palette-input')!;
  await act(() => { input.value = 'Board: Action'; input.dispatchEvent(new Event('input', { bubbles: true })); });
  await settle();
  const option = s.el.querySelector<HTMLElement>('[role=option]:nth-child(20)')!;
  let scrolled = 0;
  option.scrollIntoView = (options) => { equal((options as ScrollIntoViewOptions).block, 'nearest'); scrolled++; };
  for (let i = 0; i < 19; i++) {
    await act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); });
  }
  await settle();
  equal(input.getAttribute('aria-activedescendant'), option.id);
  equal(option.getAttribute('aria-selected'), 'true');
  ok(scrolled > 0);
  equal(document.activeElement, input, 'typing focus remains in the search field');
});


test("shared Save settles program text once per shortcut, including distraction-free mode", async () => {
  const path = "Prg/intro.prg";
  const s = await setup(undefined, { ...FILES, [path]: new TextEncoder().encode("x = 1\n") });
  const opened = await openProgramDocument(s.host.fs, createDocumentIdentity("memory-project", path));
  ok(opened.ok);
  const doc = opened.document;
  let saves = 0;
  const { mount } = await import("@tk-reawakened/editor-ui");
  let handle: ReturnType<typeof mount> | undefined;
  await act(() => { handle = mount(s.editorSlot()!, { nativeRegionBrushAuthoring: null,
    document: { kind: doc.kind, identity: doc.identity, getSnapshot: () => doc.getSnapshot(), subscribe: (listener) => doc.subscribe(listener), apply: (command: Parameters<typeof doc.apply>[0]) => doc.apply(command), resolveConflict: (choice) => doc.resolveConflict(choice), save: () => { saves++; return doc.save(); } },
    services: s.host,
  }); });
  try {
    await settle();
    let targetSaves = 0;
    const textarea = s.el.querySelector<HTMLTextAreaElement>('textarea')!;
    // Like Monaco's onKeyDown, a text surface may implement its own Save binding.
    textarea.addEventListener('keydown', (event) => { if (event.ctrlKey && event.key === 's') targetSaves++; });
    await act(() => { textarea.value = 'x = 2\n'; textarea.dispatchEvent(new Event('input', { bubbles: true })); });
    await key(textarea, 's', { ctrlKey: true });
    equal(saves, 1); equal(targetSaves, 0);
    equal(new TextDecoder().decode(s.host.bytesOf(path)!), 'x = 2\n');
    await click(button(s.el, 'Distraction-free'));
    await act(() => { textarea.value = 'x = 3\n'; textarea.dispatchEvent(new Event('input', { bubbles: true })); });
    await key(textarea, 's', { ctrlKey: true });
    equal(saves, 2); equal(targetSaves, 0);
    equal(new TextDecoder().decode(s.host.bytesOf(path)!), 'x = 3\n');
  } finally { await act(() => handle?.dispose()); }
});
test("Run uses the active document's declared game owner, not the originally selected project's layout", async () => {
  const path = "Game/B/Boards/Map.brd";
  const launches: Launch[] = [];
  const launcher: Launcher = {
    current: () => null,
    unavailable: () => null,
    launch: async (launch) => {
      launches.push(launch);
      return { ok: false, reason: "refused", message: "captured by test" };
    },
    dispose: () => {},
  };
  const shell = await setup(["folderWrite"], { ...FILES, [path]: exampleBoard(), "Main/B.gam": exampleMain(9) }, {
    launcher,
    projectLayoutForPath: (active) => ({ projectFolder: active?.startsWith("Game/B/") ? "Game/B" : "Game/A" }),
    mainForPath: (active) => active?.startsWith("Game/B/") ? "Main/B.gam" : "Main/A.gam",
  });
  const opened = await shell.tree.open(path);
  ok(opened.ok && opened.via === "document");
  shell.tabs.open(opened.document);
  await settle();
  const runButton = shell.el.querySelector<HTMLButtonElement>(".tkr-run-start");
  ok(runButton);
  await act(() => { runButton.click(); });
  await settle();
  deepEqual(launches[0], { kind: "game", main: "Main/B.gam", projectFolder: "Game/B" });
});
test("Run pairs the selected game's main with its layout when the active board has no declared owner", async () => {
  const launches: Launch[] = [];
  const launcher: Launcher = {
    current: () => null,
    unavailable: () => null,
    launch: async (launch) => {
      launches.push(launch);
      return { ok: false, reason: "refused", message: "captured by test" };
    },
    dispose: () => {},
  };
  const shell = await setup(["folderWrite"], { ...FILES, "Main/A.gam": exampleMain(9) }, {
    launcher,
    main: "Main/A.gam",
    projectLayout: { projectFolder: "Game/A" },
    projectLayoutForPath: () => ({ projectFolder: "" }),
    mainForPath: () => null,
  });
  const opened = await shell.tree.open("Boards/village.brd");
  ok(opened.ok && opened.via === "document");
  shell.tabs.open(opened.document);
  await settle();
  const runButton = shell.el.querySelector<HTMLButtonElement>(".tkr-run-start");
  ok(runButton);
  await act(() => { runButton.click(); });
  await settle();
  deepEqual(launches[0], { kind: "game", main: "Main/A.gam", projectFolder: "Game/A" });
});

test("the inspector shelf resolves layout and curation port for the active game's non-board tab", async () => {
  // Regression #4491: switching to a non-board tab in game B must switch the shelf's layout and curator with it,
  // and a game with no curator must leave the registered command disabled with a reason, not run game A's port.
  const sheet = (color: number): Uint8Array => {
    const encoded = writeTileset({
      version: 20, detail: tilesetDetail(1)!, residue: Uint8Array.of(0),
      tiles: [{ pixels: new Uint8Array(32 * 32 * 3).fill(color) }],
    });
    ok(encoded.ok);
    return encoded.value;
  };
  const portA = { dispatch: async () => platformError("not-found" as const, "No curation session in this test.") };
  const LAYOUT_A = { projectFolder: "Game/A" };
  const LAYOUT_B = { projectFolder: "Game/B" };
  const s = await setup(["folderWrite"], {
    ...FILES,
    "Game/A/Tiles/Alpha.tst": sheet(10),
    "Game/B/Tiles/Beta.tst": sheet(20),
    // Game settings tabs: a program now puts its quick reference in the shelf, so the non-board tab is the main file.
    "Game/A/Main/A.gam": exampleMain(9),
    "Game/B/Main/B.gam": exampleMain(9),
  }, {
    browserSession: createBrowserSession(),
    browserCurationPort: portA,
    browserCurationPortForPath: (path) => path !== null && path.startsWith("Game/B/") ? null : portA,
    projectLayoutForPath: (path) => path?.startsWith("Game/B/") ? LAYOUT_B : LAYOUT_A,
    mainForPath: (path) => path?.startsWith("Game/B/") ? "Main/B.gam" : "Main/A.gam",
  });
  const open = async (path: string): Promise<AnyDocument> => {
    const opened = await s.tree.open(path);
    if (!opened.ok || opened.via !== "document") throw new Error(`could not open ${path}`);
    s.tabs.open(opened.document);
    await settle();
    return opened.document;
  };
  const a = await open("Game/A/Main/A.gam");
  const b = await open("Game/B/Main/B.gam");
  const shelf = (): HTMLElement => {
    const found = s.el.querySelector<HTMLElement>('section[aria-label="Tileset browser"]');
    ok(found, "the right inspector shelf renders for a non-board tab");
    return found;
  };
  const sources = (): string[] => [...shelf().querySelectorAll("option")].map((option) => option.textContent ?? "");

  s.tabs.activate(a.identity.key);
  await settle();
  ok(sources().some((text) => text.includes("Alpha.tst")), `game A's tileset is listed: ${sources().join(", ")}`);
  ok(!sources().some((text) => text.includes("Beta.tst")), "game A's shelf must not list game B's tileset");
  ok(shelf().querySelector('button[data-command="tilesetBrowser.curate"]'), "game A has a curator");

  s.tabs.activate(b.identity.key);
  await settle();
  ok(sources().some((text) => text.includes("Beta.tst")), `game B's tileset is listed: ${sources().join(", ")}`);
  ok(!sources().some((text) => text.includes("Alpha.tst")), "game B's shelf must not keep game A's listing");
  const staleButton = shelf().querySelector('button[data-command="tilesetBrowser.curate"]');
  equal(staleButton === null, true, "no port means no shelf button");
  const registry = commandScopeRegistry(shelf());
  ok(registry, "the shelf exposes its commands to the palette");
  const command = registry.getCommand("tilesetBrowser.curate");
  ok(command, "the curator command stays registered");
  equal(command.disabled, true, "without a port the registered command is disabled");
  match(command.disabledReason ?? "", /available curator/);
});
test("workbench toolbar keeps one Save control and retains Save All in File and the palette", async () => {
  const launcher: Launcher = {
    current: () => null,
    unavailable: () => null,
    launch: async () => ({ ok: false, reason: "refused", message: "captured by test" }),
    dispose: () => {},
  };
  const s = await setup(["folderWrite"], FILES, { launcher, main: "Main/example.gam" });
  ok(button(s.el, "Save"), "the shared Save action stays visible");
  equal(s.el.querySelector(".tkr-workbench-save-all"), null, "Save All is not duplicated beside the shared Save action");

  await menuItem(s.el, "Application menu", "Save All");

  const runGroup = s.el.querySelector<HTMLElement>(".tkr-run-control");
  ok(runGroup, "the run group remains visible");
  equal(runGroup.getAttribute("role"), "group");
  ok(runGroup.querySelector('[data-command="runControl.run"]'), "Run stays inside the visual group");
  ok(runGroup.querySelector('select[aria-label="Run setup"]'), "the setup picker stays inside the visual group");
  ok(runGroup.querySelector('[data-command="runControl.editSetup"]'), "setup editing stays inside the visual group");

  await click(button(s.el, "Command palette"));
  const search = s.el.querySelector<HTMLInputElement>(".tkr-command-palette-input")!;
  await act(() => {
    search.value = "> Save All";
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
  ok(s.el.querySelector('[role="option"]')?.textContent?.includes("Save All"),
    "Save All stays registered in the command palette");
});

test("the board palette and header use the same inspector toggle", async () => {
  let toggles = 0;
  const s = await setup(["folderWrite", "openExternal"], FILES, {
    menuIconUrl: "/dist/tkr-32.png",
    onInspectorElement: () => undefined,
    onToggleBoardInspector: () => { toggles++; },
  });
  const opened = await s.tree.open("Boards/village.brd");
  if (!opened.ok || opened.via !== "document") throw new Error("could not open the board fixture");
  s.tabs.open(opened.document);
  await settle();

  await click(button(s.el, "Command palette"));
  const search = s.el.querySelector<HTMLInputElement>(".tkr-command-palette-input")!;
  await act(() => {
    search.value = ">toggle tileset";
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
  const option = s.el.querySelector<HTMLElement>('[role="option"][data-command-id="view.toggle.tileset"]');
  ok(option !== null);
  await click(option!.querySelector("button")!);
  equal(toggles, 1, "the palette routes the board action to its inspector");
  equal(s.layout.getPanels().find((panel) => panel.id === "tileset")?.visible, true, "the palette does not mutate layout visibility");

  const header = s.el.querySelector<HTMLButtonElement>('[data-command="workbench.collapseSide.right"]');
  ok(header);
  await click(header);
  equal(toggles, 2, "the header uses the same board-inspector action");
  equal(s.layout.getPanels().find((panel) => panel.id === "tileset")?.visible, true, "the header does not mutate layout visibility");
});

test("the right drawer beside a program closes fully and opens again from the header, and stays closed", async () => {
  const s = await setup(["folderWrite", "openExternal"], { ...FILES, "Prg/hello.prg": new TextEncoder().encode("wait()\r\n") }, {
    menuIconUrl: "/dist/tkr-32.png",
    onCharacterInspectorElement: () => undefined,
  });
  const opened = await s.tree.open("Prg/hello.prg");
  ok(opened.ok && opened.via === "document");
  s.tabs.open(opened.document);
  await settle();
  const drawer = (): HTMLElement => s.el.querySelector<HTMLElement>(".tkr-workbench-inspector")!;
  const toggle = (): HTMLButtonElement => s.el.querySelector<HTMLButtonElement>('[data-command="workbench.collapseSide.right"]')!;
  equal(drawer().hidden, false);
  await act(() => toggle().click());
  await settle();
  equal(drawer().hidden, true);
  equal(s.layout.getPanels().find((panel) => panel.id === "tileset")?.visible, false, "the saved layout remembers it");
  await act(() => toggle().click());
  await settle();
  equal(drawer().hidden, false);
});
