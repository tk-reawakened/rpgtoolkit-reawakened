// The run setup form, the run status view and the header Run control (T-07, T-41; ADR 0022 D8, D8.7) over the real
// launcher, workspace and the in-memory host, under the same DOM shim as the other view tests. They reach the host only
// through platform-services: the launches stay distinct, a launch the host cannot do is disabled with the host's reason,
// unsaved work is saved first, a failed save is named, the run's snapshot and status are shown, and setups are saved in
// and run from `.tkr/launch.json`.
import { createHash } from "node:crypto";
import { after, before, test } from "node:test";
import { deepEqual, equal, match, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { createDocumentWorkspace, createLauncher, LAUNCH_SETUPS_PATH, type AnyDocument, type Launcher } from "@tk-reawakened/editor-model";
import type { Capability, RunHandle } from "@tk-reawakened/platform-services";
import { createMemoryPlatformServices, type MemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import type { RunSetupOutcome, ViewHandle } from "@tk-reawakened/editor-ui";
import { exampleBoard, exampleMain } from "./fixtures.ts";

type Index = typeof import("../src/index.ts");
let mountRun: Index["mountRun"];
let mountRunStatus: Index["mountRunStatus"];
let mountRunControl: Index["mountRunControl"];
let act: (callback: () => void | Promise<void>) => Promise<void> | void;

before(async () => {
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  ({ mountRun, mountRunStatus, mountRunControl } = await import("@tk-reawakened/editor-ui"));
});

after(() => GlobalRegistrator.unregister());

const MAIN = "Main/example.gam";
const FILES = {
  [MAIN]: exampleMain(9),
  "Boards/village.brd": exampleBoard(),
  "Boards/caves.brd": exampleBoard(),
  "Prg/hello.prg": new Uint8Array([0x6d, 0x77, 0x69, 0x6e]),
  "Chrs/hero.tem": new Uint8Array([1]),
  "Chrs/second.tem": new Uint8Array([3]),
  "Bitmap/window.png": new Uint8Array([2]),
};
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

interface Setup {
  readonly host: MemoryPlatformServices;
  readonly el: HTMLElement;
  readonly main: AnyDocument;
  readonly finishLaunch: () => Promise<unknown>;
  readonly launcher: Launcher;
  readonly view: ViewHandle;
  /** What the form said it did, latest last. */
  readonly outcomes: RunSetupOutcome[];
}

async function setup(capabilities: readonly Capability[], active: string | null = null, mainPath = MAIN, withStore = false): Promise<Setup> {
  document.body.replaceChildren();
  const files = { ...Object.fromEntries(Object.entries(FILES).filter(([path]) => path !== MAIN)), [mainPath]: exampleMain(9) };
  const host = createMemoryPlatformServices({ files, capabilities: ["folderWrite", ...capabilities], runRefusal: "its player boots only from the main file's start-up." });
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: host });
  const opened = await workspace.open(mainPath);
  ok(opened.ok);
  const el = document.createElement("div");
  document.body.append(el);
  const launcher = createLauncher({ services: host, workspace });
  const start = launcher.launch.bind(launcher);
  let pending: Promise<unknown> = Promise.resolve();
  launcher.launch = (request) => {
    const result = start(request);
    pending = result;
    return result;
  };
  let view: ViewHandle | undefined;
  const outcomes: RunSetupOutcome[] = [];
  const { saveLaunchSetup, deleteLaunchSetup } = await import("@tk-reawakened/editor-model");
  await act(() => {
    view = mountRun(el, {
      launcher,
      fs: host.fs,
      layout: { projectFolder: "" },
      active,
      onDone: (outcome) => outcomes.push(outcome),
      ...(withStore ? {
        store: { fs: host.fs, readOnly: null },
        onSave: async (saved, replacing) => { const result = await saveLaunchSetup(host.fs, saved, replacing ?? undefined); return result.ok ? null : result.message; },
        onDelete: async (name) => { const result = await deleteLaunchSetup(host.fs, name); return result.ok ? null : result.message; },
      } : {}),
    });
  });
  // The panel lists the project asynchronously; every section renders the Board choice once that listing lands.
  const listed = (): boolean => [...el.querySelectorAll("option")].some((option) => option.value === "Boards/village.brd");
  if (!listed()) {
    await new Promise<void>((resolve) => {
      const observer = new MutationObserver(() => {
        if (!listed()) return;
        observer.disconnect();
        resolve();
      });
      observer.observe(el, { childList: true, subtree: true });
    });
  }
  return { host, el, main: opened.document, finishLaunch: () => pending, launcher, view: view!, outcomes };
}

/** Let pending promises settle inside act until `done` holds, so every render they cause is flushed by act. */
async function until(done: () => boolean): Promise<void> {
  await act(async () => {
    for (let turn = 0; turn < 200 && !done(); turn += 1) await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
  ok(done(), "the awaited state was never reached");
}

/** Show a run in the status view, as the host's Running game tab does. */
async function statusOf(run: RunHandle): Promise<HTMLElement> {
  const el = document.createElement("div");
  document.body.append(el);
  await act(() => { mountRunStatus(el, run); });
  const current = el.querySelector<HTMLElement>('[aria-label="Current run"]');
  ok(current);
  return current;
}

function launchButton(el: HTMLElement, name: string): HTMLButtonElement {
  const button = [...el.querySelectorAll<HTMLButtonElement>("fieldset button")].find((candidate) => candidate.textContent === name);
  ok(button, `no ${name} button`);
  return button;
}

function fieldset(el: HTMLElement, legend: string): HTMLFieldSetElement {
  const found = [...el.querySelectorAll("fieldset")].find((candidate) => candidate.querySelector("legend")?.textContent === legend);
  ok(found, `no ${legend} section`);
  return found;
}

function labelled<T extends HTMLElement>(scope: HTMLElement, label: string, selector: string): T {
  const found = [...scope.querySelectorAll("label")].find((candidate) => candidate.firstChild?.textContent === label)?.querySelector<T>(selector);
  ok(found, `no ${label} field`);
  return found;
}

async function choose(select: HTMLSelectElement, ...values: string[]): Promise<void> {
  await act(() => {
    for (const option of select.options) option.selected = values.includes(option.value);
    if (select.multiple) {
      Object.defineProperty(select, "selectedOptions", {
        configurable: true,
        value: [...select.options].filter((option) => values.includes(option.value)),
      });
    }
    try {
      select.dispatchEvent(new Event("change", { bubbles: true }));
    } finally {
      if (select.multiple) Reflect.deleteProperty(select, "selectedOptions");
    }
  });
}

async function type(input: HTMLInputElement, value: string): Promise<void> {
  await act(() => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function click(button: HTMLButtonElement, finishLaunch: Setup["finishLaunch"]): Promise<void> {
  await act(async () => { button.click(); await finishLaunch(); });
}

test("the three launches are distinct, and one the host cannot do is disabled with the host's reason", async () => {
  const { el, host } = await setup(["runGame"]);
  deepEqual([...el.querySelectorAll("legend")].map((legend) => legend.textContent), ["Launch target", "Test board", "Test program"]);
  equal(launchButton(el, "Run once").disabled, false);
  const board = launchButton(el, "Test board");
  equal(board.disabled, true);
  const reason = el.querySelector(`#${board.getAttribute("aria-describedby")}`);
  equal(reason?.textContent, "This host cannot start a board test: its player boots only from the main file's start-up.");
  equal(launchButton(el, "Test program").disabled, true);
  equal(host.runs.length, 0);
});

test("Run game saves unsaved work first; the status view shows the run's snapshot and status", async () => {
  const { el, host, main, finishLaunch } = await setup(["runGame"]);
  ok(main.apply({ type: "set-game-title", title: "Run from the panel" }).ok);
  await click(launchButton(el, "Run once"), finishLaunch);
  equal(host.runs.length, 1);
  equal(main.getSnapshot().dirty, false, "saved before the run");
  const current = await statusOf(host.runs[0]!.handle);
  equal(current.querySelector(".tkr-run-state")?.textContent, "Running (tick 0)");
  const snapshot = current.querySelector('[aria-label="Run snapshot"]')!;
  equal(snapshot.querySelector("dd")?.textContent, "Game from its start-up");
  const hash = sha(host.bytesOf(MAIN)!);
  ok([...snapshot.querySelectorAll("dd")].some((dd) => dd.getAttribute("title") === hash), "the main file's SHA-256 is shown");

  await act(() => host.runs[0]!.report({ state: "stalled", stalledOn: "Tiles/grass.tst", tick: 12, board: "Boards/village.brd" }));
  equal(current.querySelector(".tkr-run-state")?.textContent, "Waiting for a file: Tiles/grass.tst (tick 12, on Boards/village.brd)");
  await act(() => host.runs[0]!.report({ state: "paused", stalledOn: null, tick: 12 }));
  equal(current.querySelector(".tkr-run-state")?.textContent, "Paused · Click the game (tick 12, on Boards/village.brd)", "a game that lost focus is not Running (#5159)");
  ok([...current.querySelectorAll("button")].some((button) => button.textContent === "Stop"), "a paused game can still be stopped");
  await act(() => host.runs[0]!.report({ state: "running", stalledOn: null, tick: 13, diagnostics: [{ code: "asset.missing", file: "Boards/village.brd", line: 0, message: "Tiles/gone.tst is missing" }] }));
  equal(current.querySelector(".tkr-run-diagnostics li")?.textContent, "Boards/village.brd: Tiles/gone.tst is missing (asset.missing)");
  const stop = [...current.querySelectorAll("button")].find((button) => button.textContent === "Stop")!;
  await act(() => { stop.click(); });
  ok(host.runs[0]!.stopped());
  equal(current.querySelector(".tkr-run-state")?.textContent, "Ended: The run was stopped. (tick 13, on Boards/village.brd)");
});

test("the form tells its opener about the run it started, and a new run stops the one before", async () => {
  const { el, host, launcher, outcomes, finishLaunch } = await setup(["runGame"]);
  await click(launchButton(el, "Run once"), finishLaunch);
  deepEqual(outcomes, [{ kind: "launched", handle: host.runs[0]!.handle, setup: null }]);
  await act(async () => { await launcher.launch({ kind: "game", main: MAIN, projectFolder: "" }); });
  ok(host.runs[0]!.stopped(), "the earlier run is stopped, not orphaned");
  ok(!host.runs[1]!.stopped());
  equal(launcher.current(), host.runs[1]!.handle);
});

test("a main file outside Main/ is found and run", async () => {
  const { el, host, finishLaunch } = await setup(["runGame"], null, "Games/Only.gam");
  const button = launchButton(el, "Run once");
  equal(button.disabled, false);
  await click(button, finishLaunch);
  equal(host.runs[0]!.launch.main, "Games/Only.gam");
});

test("a failed save stops the run and the panel names the document", async () => {
  const { el, host, main, finishLaunch } = await setup(["runGame"]);
  ok(main.apply({ type: "set-game-title", title: "Not run" }).ok);
  host.failWrites({ code: "permission-denied", message: "read-only" });
  await click(launchButton(el, "Run once"), finishLaunch);
  equal(host.runs.length, 0);
  const alert = el.querySelector('[role="alert"]');
  ok(alert?.textContent?.startsWith(`${MAIN} could not be saved`), alert?.textContent ?? "no alert");
});

test("Test board requires a party and preserves selection order with the first member as leader", async () => {
  const { el, host, finishLaunch } = await setup(["runGame", "runBoard"], "Boards/village.brd");
  const section = fieldset(el, "Test board");
  equal(labelled<HTMLSelectElement>(section, "Board", "select").value, "Boards/village.brd");
  const runButton = launchButton(el, "Test board");
  equal(runButton.disabled, true);
  equal(section.querySelector(".tkr-run-unavailable")?.textContent, "Choose party members");
  await type(labelled<HTMLInputElement>(section, "Column", "input"), "4");
  await type(labelled<HTMLInputElement>(section, "Row", "input"), "7");
  const party = labelled<HTMLSelectElement>(section, "Party", "select");
  equal(party.multiple, true);
  deepEqual([...party.options].map((option) => option.value), ["Chrs/hero.tem", "Chrs/second.tem"]);
  await choose(party, "Chrs/second.tem");
  await choose(party, "Chrs/hero.tem", "Chrs/second.tem");
  equal(runButton.disabled, false);
  await click(runButton, finishLaunch);
  deepEqual(host.runs[0]!.launch, { kind: "board", main: MAIN, projectFolder: "", start: { board: "Boards/village.brd", x: 4, y: 7, layer: 1 }, party: ["Chrs/second.tem", "Chrs/hero.tem"], expectedFiles: null });
  equal((await statusOf(host.runs[0]!.handle)).querySelector('[aria-label="Run snapshot"] dd')?.textContent, "Board test at Boards/village.brd (4, 7, layer 1)");
});

test("Test program runs one program under the fixture the panel names", async () => {
  const { el, host, finishLaunch } = await setup(["runProgram"]);
  const section = fieldset(el, "Test program");
  await choose(labelled<HTMLSelectElement>(section, "Start board", "select"), "Boards/caves.brd");
  await type(labelled<HTMLInputElement>(section, "Layer", "input"), "2");
  await type(labelled<HTMLInputElement>(section, "Font", "input"), "Arial");
  await type(labelled<HTMLInputElement>(section, "Font size", "input"), "14");
  await choose(labelled<HTMLSelectElement>(section, "Message window picture", "select"), "Bitmap/window.png");
  await click(launchButton(el, "Test program"), finishLaunch);
  deepEqual(host.runs[0]!.launch, {
    kind: "program",
    main: MAIN,
    projectFolder: "",
    program: "Prg/hello.prg",
    fixture: { id: "Unsaved test settings", party: [], font: "Arial", fontSize: 14, windowGraphic: "Bitmap/window.png", start: { board: "Boards/caves.brd", x: 1, y: 1, layer: 2 } },
  });
  equal((await statusOf(host.runs[0]!.handle)).querySelector('[aria-label="Run snapshot"] dd')?.textContent, 'Program test of Prg/hello.prg with fixture "Unsaved test settings" at Boards/caves.brd (1, 1, layer 2)');
});

test("a named setup is saved in .tkr/launch.json and Save and run runs it with its name as the fixture id", async () => {
  const { el, host, outcomes, finishLaunch } = await setup(["runProgram"], "Prg/hello.prg", MAIN, true);
  await act(() => { [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((tab) => tab.textContent === "Test program")!.click(); });
  const save = [...el.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Save Run Setup")!;
  equal(save.disabled, true, "a setup needs a name");
  equal(el.querySelector(".tkr-run-save .tkr-run-unavailable")?.textContent, "Name setup first");
  await type(labelled<HTMLInputElement>(el, "Setup name", "input"), "Shop test");
  await choose(labelled<HTMLSelectElement>(fieldset(el, "Test program"), "Start board", "select"), "Boards/caves.brd");
  const saveAndRun = [...el.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Save and run")!;
  await act(() => { saveAndRun.click(); });
  await until(() => outcomes.length === 1);
  await act(async () => { await finishLaunch(); });
  deepEqual(JSON.parse(new TextDecoder().decode(host.bytesOf(LAUNCH_SETUPS_PATH)!)), {
    version: 1,
    configurations: [{ name: "Shop test", kind: "program", program: "Prg/hello.prg", fixture: { party: [], start: { board: "Boards/caves.brd", x: 1, y: 1, layer: 1 } } }],
  });
  equal(host.runs.length, 1);
  equal(host.runs[0]!.launch.kind === "program" ? host.runs[0]!.launch.fixture.id : null, "Shop test");
  deepEqual(outcomes.map((outcome) => outcome.kind === "launched" ? outcome.setup : outcome.kind), ["Shop test"]);
});

test("the Run control runs the game by default, lists saved setups, marks a bad one unavailable and runs the chosen setup", async () => {
  document.body.replaceChildren();
  const host = createMemoryPlatformServices({
    files: {
      ...FILES,
      [LAUNCH_SETUPS_PATH]: new TextEncoder().encode(JSON.stringify({
        version: 1,
        configurations: [
          { name: "Village", kind: "board", start: { board: "Boards/village.brd", x: 2, y: 3, layer: 1 }, party: ["Chrs/hero.tem"], seed: 5 },
          { name: "Broken", kind: "nope" },
        ],
      })),
    },
    capabilities: ["folderWrite", "runGame", "runBoard"],
  });
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: host });
  const launcher = createLauncher({ services: host, workspace });
  const remembered: (string | null)[] = [];
  const shown: RunHandle[] = [];
  const el = document.createElement("div");
  document.body.append(el);
  let control: ViewHandle | undefined;
  await act(() => {
    control = mountRunControl(el, {
      launcher,
      fs: host.fs,
      layout: { projectFolder: "" },
      main: MAIN,
      store: { fs: host.fs, readOnly: null },
      memory: { get: async () => null, set: (name) => { remembered.push(name); } },
      onRun: (handle) => shown.push(handle),
    });
  });
  const chooser = el.querySelector<HTMLSelectElement>('select[aria-label="Run setup"]')!;
  await until(() => chooser.options.length === 4);
  deepEqual([...chooser.options].map((option) => [option.textContent, option.disabled]), [
    ["Game start-up", false],
    ["Village", false],
    ['Broken (unavailable: kind must be "game", "board" or "program".)', true],
    ["Add setup…", false],
  ]);
  const run = el.querySelector<HTMLButtonElement>('button[aria-label="Run"]')!;
  await act(() => { run.click(); });
  await until(() => shown.length === 1);
  deepEqual(host.runs[0]!.launch, { kind: "game", main: MAIN, projectFolder: "" });
  ok([...el.querySelectorAll("button")].some((button) => button.textContent === "Stop"), "Stop shows while the game runs");
  await choose(chooser, "Village");
  deepEqual(remembered, ["Village"], "the choice is remembered per user");
  await act(() => { run.click(); });
  await until(() => shown.length === 2);
  deepEqual(host.runs[1]!.launch, { kind: "board", main: MAIN, projectFolder: "", seed: 5, start: { board: "Boards/village.brd", x: 2, y: 3, layer: 1 }, party: ["Chrs/hero.tem"], expectedFiles: null });
  ok(host.runs[0]!.stopped(), "the earlier run is stopped");
  deepEqual(shown, [host.runs[0]!.handle, host.runs[1]!.handle], "each run is handed to the host to show");
  // Unmount inside act so no effect is left scheduled after the DOM shim is removed.
  await act(() => { control!.dispose(); });
});

test("a setup save or deletion that finishes after Cancel still updates the setup list (#5272)", async () => {
  document.body.replaceChildren();
  const host = createMemoryPlatformServices({ files: FILES, capabilities: ["folderWrite", "runGame"] });
  const launcher = createLauncher({ services: host, workspace: createDocumentWorkspace({ projectId: "memory-project", services: host }) });
  let release!: () => void;
  let writes = 0;
  const hold = (): Promise<void> => { writes += 1; return new Promise((resolve) => { release = resolve; }); };
  const fs = new Proxy(host.fs, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key);
      if (typeof value !== "function") return value;
      const call = value.bind(target) as (...args: unknown[]) => unknown;
      return key === "write" ? async (...args: unknown[]) => { await hold(); return call(...args); } : call;
    },
  });
  const el = document.createElement("div");
  document.body.append(el);
  let control!: ViewHandle;
  await act(() => { control = mountRunControl(el, { launcher, fs: host.fs, layout: { projectFolder: "" }, main: MAIN, store: { fs, readOnly: null } }); });
  const names = (): (string | null)[] => [...el.querySelectorAll('select[aria-label="Run setup"] option')].map((option) => option.textContent);
  const press = async (label: string): Promise<void> => {
    const button = [...el.querySelectorAll<HTMLButtonElement>("button")].find((candidate) => (candidate.getAttribute("aria-label") ?? candidate.textContent) === label);
    ok(button, `missing button: ${label}`);
    await act(() => { button.click(); });
  };
  await press("New run setup");
  await type(labelled<HTMLInputElement>(el, "Setup name", "input"), "Late");
  await press("Save Run Setup");
  await until(() => writes === 1);
  await press("Cancel");
  equal(el.querySelector('[role="dialog"]'), null);
  deepEqual(names(), ["Game start-up", "Add setup…"], "nothing is listed before the save finishes");
  release();
  // Two steps: effects started by a render only run once the first wait is over.
  const saved = (): boolean => new TextDecoder().decode(host.bytesOf(LAUNCH_SETUPS_PATH) ?? new Uint8Array()).includes("Late");
  await until(saved);
  await until(() => names().includes("Late"));
  equal(el.querySelector<HTMLSelectElement>('select[aria-label="Run setup"]')!.value === "Late", false, "a cancelled form does not choose the setup");

  await choose(el.querySelector<HTMLSelectElement>('select[aria-label="Run setup"]')!, "Late");
  await press("Edit Late");
  await press("Delete");
  await until(() => writes === 2);
  await press("Cancel");
  release();
  await until(() => !saved());
  await until(() => !names().includes("Late"));
  await act(() => { control.dispose(); });
});

for (const [moment, begun] of [["before the game starts", false], ["at the moment the game starts", true]] as const) {
  test(`Cancel ${moment} leaves no run without a Stop button (#5289)`, async () => {
    document.body.replaceChildren();
    const host = createMemoryPlatformServices({ files: FILES, capabilities: ["folderWrite", "runGame"] });
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let asked = false;
    const answers: unknown[] = [];
    const service = host.run!;
    const run: typeof service = {
      ...service,
      unavailable: service.unavailable,
      startGame: async (...args) => {
        const early = begun ? await service.startGame(...args) : null;
        asked = true;
        await held;
        const result = early ?? await service.startGame(...args);
        answers.push(result.ok);
        return result;
      },
    };
    const inner = createLauncher({ services: { capabilities: host.capabilities, run }, workspace: createDocumentWorkspace({ projectId: "memory-project", services: host }) });
    let launched: ReturnType<Launcher["launch"]> | undefined;
    const launcher: Launcher = { ...inner, launch: (...args) => launched = inner.launch(...args) };
    const el = document.createElement("div");
    document.body.append(el);
    let control!: ViewHandle;
    await act(() => { control = mountRunControl(el, { launcher, fs: host.fs, layout: { projectFolder: "" }, main: MAIN, store: { fs: host.fs, readOnly: null } }); });
    const press = async (label: string): Promise<void> => {
      const button = [...el.querySelectorAll<HTMLButtonElement>("button")].find((candidate) => (candidate.getAttribute("aria-label") ?? candidate.textContent) === label);
      ok(button, `missing button: ${label}`);
      await act(() => { button.click(); });
    };
    await press("New run setup");
    await until(() => [...el.querySelectorAll<HTMLButtonElement>("button")].some((button) => button.textContent === "Run once" && !button.disabled));
    await press("Run once");
    await until(() => asked);
    await press("Cancel");
    release();
    await until(() => answers.length === 1);
    ok((await launched)?.ok === false, "the launch is refused");
    deepEqual(answers, [begun], "the host answered the launch");
    equal(launcher.current(), null, "the editor holds no run it did not show");
    ok(host.runs.every((started) => started.stopped()), "a run that had started is stopped");
    equal(host.runs.length, begun ? 1 : 0);
    await act(() => { control.dispose(); });
  });
}

test("a run started from the form still passes the host's check after the form has closed (#5289)", async () => {
  document.body.replaceChildren();
  const host = createMemoryPlatformServices({ files: FILES, capabilities: ["folderWrite", "runGame"] });
  const service = host.run!;
  let check: (() => { readonly ok: boolean }) | null = null;
  const run: typeof service = {
    ...service,
    unavailable: service.unavailable,
    startGame: (launch, guard) => { check = guard?.check ?? null; return service.startGame(launch, guard); },
  };
  const launcher = createLauncher({ services: { capabilities: host.capabilities, run }, workspace: createDocumentWorkspace({ projectId: "memory-project", services: host }) });
  const el = document.createElement("div");
  document.body.append(el);
  let control!: ViewHandle;
  await act(() => { control = mountRunControl(el, { launcher, fs: host.fs, layout: { projectFolder: "" }, main: MAIN, store: { fs: host.fs, readOnly: null } }); });
  const button = (label: string): HTMLButtonElement | undefined => [...el.querySelectorAll<HTMLButtonElement>("button")].find((candidate) => (candidate.getAttribute("aria-label") ?? candidate.textContent) === label);
  await act(() => { button("New run setup")!.click(); });
  await until(() => button("Run once")?.disabled === false);
  await act(() => { button("Run once")!.click(); });
  await until(() => el.querySelector('[role="dialog"]') === null);
  ok(button("Stop"), "the header can stop the run");
  // The web host asks once more when the player has loaded, long after the form closed.
  equal(check!().ok, true, "a launch that was accepted is not a cancelled one");
  await act(() => { control.dispose(); });
});

/** A Run control over a project whose setup file writes wait for `release`, and can be made to fail. */
async function heldControl(files: Readonly<Record<string, Uint8Array>> = FILES, list?: ReturnType<typeof createMemoryPlatformServices>["fs"]["list"]) {
  document.body.replaceChildren();
  const host = createMemoryPlatformServices({ files, capabilities: ["folderWrite", "runGame", "runBoard", "runProgram"] });
  const real = createLauncher({ services: host, workspace: createDocumentWorkspace({ projectId: "memory-project", services: host }) });
  const refuseRun: { message: string | null; wait?: Promise<void> } = { message: null };
  const launches: Parameters<typeof real.launch>[0][] = [];
  const launcher: typeof real = { ...real, launch: async (...args) => {
    launches.push(args[0]);
    await refuseRun.wait;
    return refuseRun.message === null ? real.launch(...args) : { ok: false, message: refuseRun.message } as Awaited<ReturnType<typeof real.launch>>;
  } };
  const state = { writes: 0, fail: false, throws: false, release: (): void => undefined };
  const fs = new Proxy(host.fs, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key);
      if (typeof value !== "function") return value;
      const call = value.bind(target) as (...args: unknown[]) => unknown;
      return key !== "write" ? call : async (...args: unknown[]) => {
        await new Promise<void>((resolve) => { state.writes += 1; state.release = resolve; });
        if (state.throws) throw new Error("The disk went away.");
        return state.fail ? { ok: false, error: { code: "io-error", message: "The disk is full." } } : call(...args);
      };
    },
  });
  const el = document.createElement("div");
  document.body.append(el);
  let control!: ViewHandle;
  await act(() => { control = mountRunControl(el, { launcher, fs: list === undefined ? host.fs : { ...host.fs, list }, layout: { projectFolder: "" }, main: MAIN, store: { fs, readOnly: null } }); });
  const button = (label: string): HTMLButtonElement => {
    const found = [...el.querySelectorAll<HTMLButtonElement>("button")].find((candidate) => (candidate.getAttribute("aria-label") ?? candidate.textContent) === label);
    ok(found, `missing button: ${label}`);
    return found;
  };
  const press = async (label: string): Promise<void> => { await act(() => { button(label).click(); }); };
  return { el, host, state, launches, refuseRun, button, press, dispose: () => act(() => { control.dispose(); }) };
}
const setupFile = (...configurations: readonly object[]): Readonly<Record<string, Uint8Array>> =>
  ({ ...FILES, [LAUNCH_SETUPS_PATH]: new TextEncoder().encode(JSON.stringify({ version: 1, configurations })) });

test("each run setup action says the true reason it is off (#5293)", async () => {
  const c = await heldControl(setupFile({ name: "Start", kind: "game" }));
  await until(() => c.el.querySelectorAll('select[aria-label="Run setup"] option').length === 3);
  await choose(c.el.querySelector<HTMLSelectElement>('select[aria-label="Run setup"]')!, "Start");
  await c.press("Edit Start");
  await until(() => !c.button("Save and run").disabled);
  await act(() => { [...c.el.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((tab) => tab.textContent === "Test board")!.click(); });
  equal(c.button("Save and run").title, "Choose party members", "a missing party is not a run in progress");
  await act(() => { [...c.el.querySelectorAll<HTMLButtonElement>('[role="tab"]')][0]!.click(); });
  await c.press("Save Run Setup");
  await until(() => c.state.writes === 1);
  for (const label of ["Save Run Setup", "Save and run", "Run once", "Delete"]) equal(c.button(label).title, "Saving setup", label);
  c.state.release();
  await until(() => c.el.querySelector('[role="dialog"]') === null);
  await c.dispose();
});

test("deleting a run setup is named as the reason the other actions wait (#5293)", async () => {
  const c = await heldControl(setupFile({ name: "Start", kind: "game" }));
  await until(() => c.el.querySelectorAll('select[aria-label="Run setup"] option').length === 3);
  await choose(c.el.querySelector<HTMLSelectElement>('select[aria-label="Run setup"]')!, "Start");
  await c.press("Edit Start");
  await until(() => !c.button("Save and run").disabled);
  await c.press("Delete");
  await until(() => c.state.writes === 1);
  for (const label of ["Save Run Setup", "Save and run", "Run once", "Delete"]) equal(c.button(label).title, "Deleting setup", label);
  c.state.release();
  await until(() => c.el.querySelector('[role="dialog"]') === null);
  await c.dispose();
});

test("renaming the chosen setup and cancelling during its save keeps it chosen (#5293)", async () => {
  const c = await heldControl(setupFile({ name: "Start", kind: "game" }));
  await until(() => c.el.querySelectorAll('select[aria-label="Run setup"] option').length === 3);
  const list = (): HTMLSelectElement => c.el.querySelector<HTMLSelectElement>('select[aria-label="Run setup"]')!;
  await choose(list(), "Start");
  await c.press("Edit Start");
  await type(labelled<HTMLInputElement>(c.el, "Setup name", "input"), "Renamed");
  await c.press("Save Run Setup");
  await until(() => c.state.writes === 1);
  await c.press("Cancel");
  c.state.release();
  // Two steps: effects started by a render only run once the first wait is over.
  await until(() => new TextDecoder().decode(c.host.bytesOf(LAUNCH_SETUPS_PATH)!).includes("Renamed"));
  await until(() => [...list().options].some((option) => option.textContent === "Renamed"));
  equal(list().value, "Renamed");
  await c.dispose();
});

test("a save that fails after Cancel is reported in the header (#5293)", async () => {
  const c = await heldControl();
  await c.press("New run setup");
  await type(labelled<HTMLInputElement>(c.el, "Setup name", "input"), "Late");
  await c.press("Save Run Setup");
  await until(() => c.state.writes === 1);
  await c.press("Cancel");
  ok(c.el.querySelector('[role="alert"]') === null);
  c.state.fail = true;
  c.state.release();
  await until(() => c.el.querySelector('[role="alert"]') !== null);
  match(c.el.querySelector('[role="alert"]')!.textContent ?? "", /The disk is full/);
  await c.press("New run setup");
  ok(c.el.querySelector('[role="alert"]') === null, "opening the form again answers the message");
  await c.dispose();
});

test("a setup keeps its own game when it is saved before the project is listed (#5293)", async () => {
  const c = await heldControl(setupFile({ name: "Second", kind: "game", main: "Main/other.gam" }), async () => ({ ok: false, error: { code: "io-error", message: "gone" } }) as never);
  await until(() => c.el.querySelectorAll('select[aria-label="Run setup"] option').length === 3);
  await choose(c.el.querySelector<HTMLSelectElement>('select[aria-label="Run setup"]')!, "Second");
  await c.press("Edit Second");
  await until(() => c.button("Run once").title === "Project files unavailable");
  await c.press("Save Run Setup");
  await until(() => c.state.writes === 1);
  c.state.release();
  await until(() => c.el.querySelector('[role="dialog"]') === null);
  deepEqual(JSON.parse(new TextDecoder().decode(c.host.bytesOf(LAUNCH_SETUPS_PATH)!)).configurations, [{ name: "Second", kind: "game", main: "Main/other.gam" }]);
  await c.dispose();
});

test("a setup saved by a refused Save and run can be saved again under a new name (#5293)", async () => {
  const c = await heldControl();
  await c.press("New run setup");
  await type(labelled<HTMLInputElement>(c.el, "Setup name", "input"), "First");
  await until(() => !c.button("Save and run").disabled);
  c.refuseRun.message = "The player is not available.";
  await c.press("Save and run");
  await until(() => c.state.writes === 1);
  c.state.release();
  await until(() => c.el.textContent!.includes("The player is not available."));
  await type(labelled<HTMLInputElement>(c.el, "Setup name", "input"), "Second");
  await c.press("Save Run Setup");
  await until(() => c.state.writes === 2);
  c.state.release();
  await until(() => c.el.querySelector('[role="dialog"]') === null);
  deepEqual(JSON.parse(new TextDecoder().decode(c.host.bytesOf(LAUNCH_SETUPS_PATH)!)).configurations, [{ name: "Second", kind: "game" }]);
  await c.dispose();
});

const savedSetups = (host: MemoryPlatformServices): unknown => (JSON.parse(new TextDecoder().decode(host.bytesOf(LAUNCH_SETUPS_PATH)!)) as { configurations: unknown }).configurations;
/** Wait in steps: an effect that a render starts, such as listing another game's folder, runs only when a step ends. */
async function untilListed(done: () => boolean): Promise<void> {
  for (let step = 0; step < 50 && !done(); step += 1) await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 0)); });
  ok(done(), "the awaited state was never reached");
}
async function editSetup(c: Awaited<ReturnType<typeof heldControl>>, name: string): Promise<void> {
  await until(() => c.el.querySelectorAll('select[aria-label="Run setup"] option').length === 3);
  await choose(c.el.querySelector<HTMLSelectElement>('select[aria-label="Run setup"]')!, name);
  await c.press(`Edit ${name}`);
}
async function saveForm(c: Awaited<ReturnType<typeof heldControl>>): Promise<void> {
  await c.press("Save Run Setup");
  await until(() => c.state.writes === 1);
  c.state.release();
  await until(() => c.el.querySelector('[role="dialog"]') === null);
}

/** A second game in the same project, for setups that name its folder. */
const SECOND = { "Second/Prg/hello.prg": FILES["Prg/hello.prg"], "Second/Boards/far.brd": exampleBoard(), "Second/Chrs/hero.tem": new Uint8Array([1]) };

for (const saved of [
  { name: "Kept", kind: "game", projectFolder: "Second", seed: 7 },
  { name: "Kept", kind: "program", projectFolder: "Second", seed: 7, program: "Second/Prg/hello.prg", fixture: { id: "own", party: [], start: { board: "Second/Boards/far.brd", x: 1, y: 1, layer: 1 } } },
]) {
  test(`saving a ${saved.kind} setup keeps the fields the form does not show (#5303)`, async () => {
    const c = await heldControl({ ...setupFile(saved), ...SECOND });
    await editSetup(c, "Kept");
    await until(() => !c.button("Save and run").disabled);
    await saveForm(c);
    deepEqual(savedSetups(c.host), [saved]);
    await c.dispose();
  });
}

test("Save and run starts what the saved setup says, its hidden fields too (#5303)", async () => {
  const c = await heldControl({ ...setupFile({ name: "Kept", kind: "program", projectFolder: "Second", seed: 7, program: "Second/Prg/hello.prg", fixture: { id: "own", party: [], start: { board: "Second/Boards/far.brd", x: 1, y: 1, layer: 1 } } }), ...SECOND });
  await editSetup(c, "Kept");
  await until(() => !c.button("Save and run").disabled);
  await c.press("Save and run");
  await until(() => c.state.writes === 1);
  c.state.release();
  await until(() => c.launches.length === 1);
  const launch = c.launches[0]!;
  ok(launch.kind === "program");
  deepEqual([launch.projectFolder, launch.seed, launch.fixture.id], ["Second", 7, "own"]);
  await c.dispose();
});

test("another game chosen for a setup does not keep the first game's folder (#5303)", async () => {
  const c = await heldControl({ ...setupFile({ name: "Kept", kind: "game", main: MAIN, projectFolder: "Second" }), "Main/other.gam": exampleMain(9) });
  await editSetup(c, "Kept");
  await until(() => !c.button("Save and run").disabled);
  await choose(labelled<HTMLSelectElement>(c.el, "Game", "select"), "Main/other.gam");
  await untilListed(() => !c.button("Save and run").disabled);
  await saveForm(c);
  deepEqual(savedSetups(c.host), [{ name: "Kept", kind: "game", main: "Main/other.gam" }]);
  await c.dispose();
});

test("a folder that cannot be listed is not called empty, and the setup keeps what it names there (#5303)", async () => {
  const saved = { name: "Kept", kind: "board", main: "Main/other.gam", start: { board: "Boards/far.brd", x: 1, y: 1, layer: 1 }, party: ["Chrs/hero.tem"] };
  const files = setupFile(saved);
  const listing = createMemoryPlatformServices({ files }).fs;
  const blocked = new Set(["Main", "Boards"]);
  const c = await heldControl(files, (path) => blocked.has(path) ? Promise.resolve({ ok: false, error: { code: "permission-denied", message: "no" } } as never) : listing.list(path));
  await c.press("New run setup");
  await until(() => c.button("Run once").title === "Project files unavailable");
  await c.press("Cancel");
  await editSetup(c, "Kept");
  await until(() => !c.button("Save and run").disabled);
  await saveForm(c);
  deepEqual(savedSetups(c.host), [saved]);
  await c.dispose();
});

test("a setup for another game folder keeps the board it names there (#5303)", async () => {
  const saved = { name: "Kept", kind: "board", projectFolder: "Second", start: { board: "Second/Boards/far.brd", x: 1, y: 1, layer: 1 }, party: ["Second/Chrs/hero.tem"] };
  const c = await heldControl({ ...setupFile(saved), ...SECOND });
  await editSetup(c, "Kept");
  await until(() => !c.button("Save and run").disabled);
  await saveForm(c);
  deepEqual(savedSetups(c.host), [saved]);
  await c.dispose();
});

test("a setup that names no game follows the open one, and saving it names none (#5303)", async () => {
  const c = await heldControl({ ...setupFile({ name: "Kept", kind: "game" }), "Main/aaa.gam": exampleMain(9) });
  await editSetup(c, "Kept");
  await until(() => !c.button("Save and run").disabled);
  equal(labelled<HTMLSelectElement>(c.el, "Game", "select").value, MAIN);
  await saveForm(c);
  deepEqual(savedSetups(c.host), [{ name: "Kept", kind: "game" }]);
  await c.dispose();
});

test("another game chosen for a board setup takes none of the first game's files, also before its own are listed (#5303)", async () => {
  const files = { ...setupFile({ name: "Kept", kind: "board", main: MAIN, projectFolder: "Second", start: { board: "Second/Boards/far.brd", x: 1, y: 1, layer: 1 }, party: ["Second/Chrs/hero.tem"] }), ...SECOND, "Main/other.gam": exampleMain(9) };
  const listing = createMemoryPlatformServices({ files }).fs;
  let hold: Promise<void> | undefined;
  let release!: () => void;
  const c = await heldControl(files, async (path) => { await hold; return listing.list(path); });
  await editSetup(c, "Kept");
  await until(() => !c.button("Save and run").disabled);
  hold = new Promise<void>((resolve) => { release = resolve; });
  await choose(labelled<HTMLSelectElement>(c.el, "Game", "select"), "Main/other.gam");
  for (const label of ["Save Run Setup", "Save and run"]) equal(c.button(label).title, "Loading project files…", label);
  deepEqual([...c.el.querySelectorAll<HTMLButtonElement>(".tkr-run-launch button")].map((launch) => launch.title), Array(3).fill("Loading project files…"));
  hold = undefined;
  release();
  await untilListed(() => !c.button("Save Run Setup").disabled);
  equal(c.button("Save and run").title, "Choose party members");
  await saveForm(c);
  deepEqual(savedSetups(c.host), [{ name: "Kept", kind: "board", main: "Main/other.gam", start: { board: "Boards/caves.brd", x: 1, y: 1, layer: 1 }, party: [] }]);
  await c.dispose();
});

test("a setup taken back to its first game keeps none of the other game's files (#5303)", async () => {
  const saved = { name: "Kept", kind: "board", main: MAIN, projectFolder: "Second", start: { board: "Second/Boards/far.brd", x: 1, y: 1, layer: 1 }, party: ["Second/Chrs/hero.tem"] };
  const c = await heldControl({ ...setupFile(saved), ...SECOND, "Main/other.gam": exampleMain(9) });
  await editSetup(c, "Kept");
  await until(() => !c.button("Save and run").disabled);
  const game = (): HTMLSelectElement => labelled<HTMLSelectElement>(c.el, "Game", "select");
  await choose(game(), "Main/other.gam");
  await untilListed(() => !c.button("Save Run Setup").disabled);
  await choose(labelled<HTMLSelectElement>(c.el, "Party", "select"), "Chrs/hero.tem");
  equal(c.button("Save and run").disabled, false, "a member of the game chosen now counts");
  await choose(game(), MAIN);
  await untilListed(() => !c.button("Save Run Setup").disabled);
  equal(c.button("Save and run").title, "Choose party members");
  await choose(labelled<HTMLSelectElement>(c.el, "Party", "select"), "Second/Chrs/hero.tem");
  await saveForm(c);
  deepEqual(savedSetups(c.host), [saved]);
  await c.dispose();
});

test("a folder that cannot be listed does not bring the first game's board or program into another game (#5303)", async () => {
  for (const [saved, expected] of [
    [{ name: "Kept", kind: "board", main: MAIN, projectFolder: "Second", start: { board: "Second/Boards/far.brd", x: 1, y: 1, layer: 1 }, party: ["Second/Chrs/hero.tem"] }, "Second/Boards/far.brd"],
    [{ name: "Kept", kind: "program", main: MAIN, projectFolder: "Second", program: "Second/Prg/hello.prg", fixture: { party: [], start: { board: "Second/Boards/far.brd", x: 1, y: 1, layer: 1 } } }, "Second/Prg/hello.prg"],
  ] as const) {
    const files = { ...setupFile(saved), ...SECOND, "Main/other.gam": exampleMain(9) };
    const listing = createMemoryPlatformServices({ files }).fs;
    const c = await heldControl(files, async (path) => path === "Misc" ? { ok: false, error: { code: "permission-denied", message: "no" } } as never : listing.list(path));
    await editSetup(c, "Kept");
    await until(() => [...c.el.querySelectorAll("option")].some((option) => option.value === "Main/other.gam"));
    await choose(labelled<HTMLSelectElement>(c.el, "Game", "select"), "Main/other.gam");
    await untilListed(() => !c.button("Save Run Setup").disabled);
    ok(![...c.el.querySelectorAll("option")].some((option) => option.value === expected), expected);
    await c.dispose();
  }
});

test("a setup taken back to its first game keeps its own files when a folder cannot be listed (#5303)", async () => {
  const saved = { name: "Kept", kind: "board", main: MAIN, projectFolder: "Second", start: { board: "Second/Boards/hidden.brd", x: 1, y: 1, layer: 1 }, party: ["Second/Chrs/hidden.tem"] };
  const files = { ...setupFile(saved), ...SECOND, "Main/other.gam": exampleMain(9) };
  const listing = createMemoryPlatformServices({ files }).fs;
  const c = await heldControl(files, async (path) => path === "Second/Boards" || path === "Second/Chrs" ? { ok: false, error: { code: "permission-denied", message: "no" } } as never : listing.list(path));
  await editSetup(c, "Kept");
  await until(() => !c.button("Save and run").disabled);
  const game = (): HTMLSelectElement => labelled<HTMLSelectElement>(c.el, "Game", "select");
  await choose(game(), "Main/other.gam");
  await untilListed(() => !c.button("Save Run Setup").disabled);
  await choose(game(), MAIN);
  await untilListed(() => !c.button("Save Run Setup").disabled);
  await saveForm(c);
  deepEqual(savedSetups(c.host), [saved]);
  await c.dispose();
});

test("a setup whose game is gone takes no party from that game's folder (#5303)", async () => {
  const c = await heldControl({ ...setupFile({ name: "Kept", kind: "board", main: "Main/gone.gam", projectFolder: "Second", start: { board: "Second/Boards/far.brd", x: 1, y: 1, layer: 1 }, party: ["Second/Chrs/hero.tem"] }), ...SECOND });
  await editSetup(c, "Kept");
  await untilListed(() => c.button("Save and run").title === "Choose party members");
  await saveForm(c);
  deepEqual(savedSetups(c.host), [{ name: "Kept", kind: "board", start: { board: "Boards/caves.brd", x: 1, y: 1, layer: 1 }, party: [] }]);
  await c.dispose();
});

test("a program setup takes no start board, party or picture of the game that was left (#5303)", async () => {
  const files = { ...setupFile({ name: "Kept", kind: "program", main: MAIN, projectFolder: "Second", program: "Second/Prg/hello.prg", fixture: { windowGraphic: "Second/Bitmap/w.png", party: ["Second/Chrs/hero.tem"], start: { board: "Second/Boards/far.brd", x: 1, y: 1, layer: 1 } } }), ...SECOND, "Main/other.gam": exampleMain(9) };
  const c = await heldControl(files);
  await editSetup(c, "Kept");
  await until(() => !c.button("Save and run").disabled);
  await choose(labelled<HTMLSelectElement>(c.el, "Game", "select"), "Main/other.gam");
  await untilListed(() => c.button("Save and run").title === "Choose start board");
  await saveForm(c);
  deepEqual(savedSetups(c.host), [{ name: "Kept", kind: "program", main: "Main/other.gam", program: "Prg/hello.prg", fixture: { party: [] } }]);
  await c.dispose();
});

test("a missing game and a folder that cannot be listed do not make the form read the project again and again (#5303)", async () => {
  const files = { ...setupFile({ name: "Kept", kind: "game", main: "Main/gone.gam", projectFolder: "Second" }), ...SECOND };
  const listing = createMemoryPlatformServices({ files }).fs;
  let roots = 0;
  // The open game's folder holds a link: the whole-project search passes it by, the game's own listing cannot read it.
  const c = await heldControl(files, async (path) => {
    if (path === "") roots += 1;
    if (path === "Boards" && !searching()) return { ok: false, error: { code: "permission-denied", message: "no" } } as never;
    return listing.list(path);
  });
  function searching(): boolean { return new Error().stack?.includes("listMains") === true; }
  await editSetup(c, "Kept");
  await untilListed(() => !c.button("Save and run").disabled);
  for (let turn = 0; turn < 20; turn += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1)); });
  ok(roots <= 3, `the project was read ${roots} times`);
  await c.dispose();
});

test("a setup whose game is gone does not keep that game's folder (#5303)", async () => {
  const c = await heldControl(setupFile({ name: "Kept", kind: "game", main: "Main/gone.gam", projectFolder: "Second" }));
  await editSetup(c, "Kept");
  await untilListed(() => !c.button("Save and run").disabled);
  await saveForm(c);
  deepEqual(savedSetups(c.host), [{ name: "Kept", kind: "game" }]);
  await c.dispose();
});

test("a setup keeps naming its game while another folder cannot be listed (#5303)", async () => {
  const saved = { name: "Kept", kind: "game", main: MAIN };
  const listing = createMemoryPlatformServices({ files: setupFile(saved) }).fs;
  const c = await heldControl(setupFile(saved), (path) => path === "Boards" ? Promise.resolve({ ok: false, error: { code: "permission-denied", message: "no" } } as never) : listing.list(path));
  await editSetup(c, "Kept");
  await until(() => !c.button("Save and run").disabled);
  await saveForm(c);
  deepEqual(savedSetups(c.host), [saved]);
  await c.dispose();
});

test("a seed cleared on the board tab stays cleared for the other launches (#5303)", async () => {
  const c = await heldControl(setupFile({ name: "Kept", kind: "board", seed: 7, start: { board: "Boards/village.brd", x: 1, y: 1, layer: 1 }, party: ["Chrs/hero.tem"] }));
  await editSetup(c, "Kept");
  await until(() => !c.button("Save and run").disabled);
  await type(labelled<HTMLInputElement>(c.el, "Seed", "input"), "");
  await act(() => { c.el.querySelectorAll<HTMLButtonElement>('[role="tab"]')[0]!.click(); });
  await saveForm(c);
  deepEqual(savedSetups(c.host), [{ name: "Kept", kind: "game" }]);
  await c.dispose();
});

test("a setup keeps its game when the project has none now (#5303)", async () => {
  const files = Object.fromEntries(Object.entries(setupFile({ name: "Kept", kind: "game", main: "Main/other.gam" })).filter(([path]) => path !== MAIN));
  const c = await heldControl(files);
  await editSetup(c, "Kept");
  await until(() => c.button("Run once").title === "No main file");
  await saveForm(c);
  deepEqual(savedSetups(c.host), [{ name: "Kept", kind: "game", main: "Main/other.gam" }]);
  await c.dispose();
});

test("a write that throws after Cancel is reported in the header (#5303)", async () => {
  const c = await heldControl();
  await c.press("New run setup");
  await type(labelled<HTMLInputElement>(c.el, "Setup name", "input"), "Late");
  await c.press("Save Run Setup");
  await until(() => c.state.writes === 1);
  await c.press("Cancel");
  c.state.throws = true;
  c.state.release();
  await until(() => c.el.querySelector('[role="alert"]')?.textContent === "The disk went away.");
  await c.dispose();
});

test("a saved setup does not clear the reason a run was refused (#5303)", async () => {
  const c = await heldControl();
  let answer!: () => void;
  c.refuseRun.message = "The player is not available.";
  c.refuseRun.wait = new Promise<void>((resolve) => { answer = resolve; });
  await c.press("Run");
  await c.press("New run setup");
  await type(labelled<HTMLInputElement>(c.el, "Setup name", "input"), "Late");
  answer();
  await until(() => c.el.querySelector('[role="alert"]') !== null);
  await saveForm(c);
  await until(() => c.el.querySelectorAll('select[aria-label="Run setup"] option').length === 3);
  equal(c.el.querySelector('[role="alert"]')?.textContent, "The player is not available.");
  await c.dispose();
});

test("a game started from the form clears why an earlier run was refused (#5303)", async () => {
  const c = await heldControl();
  let answer!: () => void;
  c.refuseRun.message = "The player is not available.";
  c.refuseRun.wait = new Promise<void>((resolve) => { answer = resolve; });
  await c.press("Run");
  await c.press("New run setup");
  answer();
  await until(() => c.el.querySelector('[role="alert"]') !== null);
  c.refuseRun.message = null;
  await until(() => !c.button("Run once").disabled);
  await c.press("Run once");
  await until(() => c.el.querySelector('[role="dialog"]') === null);
  ok(c.el.querySelector('[role="alert"]') === null);
  await c.dispose();
});

test("the run setup says when the project cannot be listed (#5293)", async () => {
  document.body.replaceChildren();
  const host = createMemoryPlatformServices({ files: FILES, capabilities: ["folderWrite", "runGame"] });
  const launcher = createLauncher({ services: host, workspace: createDocumentWorkspace({ projectId: "memory-project", services: host }) });
  for (const list of [
    async () => ({ ok: false, error: { code: "io-error", message: "gone" } }),
    async () => { throw new Error("gone"); },
  ] as unknown as (typeof host.fs.list)[]) {
    const el = document.createElement("div");
    document.body.append(el);
    let control!: ViewHandle;
    await act(() => { control = mountRunControl(el, { launcher, fs: { ...host.fs, list }, layout: { projectFolder: "" }, main: MAIN }); });
    await act(() => { el.querySelector<HTMLButtonElement>('[aria-label="New run setup"]')!.click(); });
    await until(() => el.querySelector(".tkr-run-unavailable")?.textContent === "Project files unavailable");
    await act(() => { control.dispose(); });
    el.remove();
  }
});

test("the run setup does not claim a file is missing before the project is listed (#5272)", async () => {
  document.body.replaceChildren();
  const host = createMemoryPlatformServices({ files: FILES, capabilities: ["folderWrite", "runGame"] });
  const launcher = createLauncher({ services: host, workspace: createDocumentWorkspace({ projectId: "memory-project", services: host }) });
  const list = (() => new Promise(() => undefined)) as unknown as typeof host.fs.list;
  const fs = new Proxy(host.fs, { get: (target, key) => key === "list" ? list : Reflect.get(target, key) as unknown });
  const el = document.createElement("div");
  document.body.append(el);
  let view!: ViewHandle;
  await act(() => { view = mountRun(el, { launcher, fs, layout: { projectFolder: "" }, active: null }); });
  equal(launchButton(el, "Run once").disabled, true);
  equal(fieldset(el, "Launch target").querySelector(".tkr-run-unavailable")?.textContent, "Loading project files…");
  await act(() => { view.dispose(); });
});
