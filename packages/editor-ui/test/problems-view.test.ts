// Problems and Bookmarks (#5216; docs/spec/engine/rpgcode-tooling.md#tool-13): the controller asks the server only while a
// tab that shows the list is open, folds open files' published diagnostics in, and the views list, filter and open entries.
import { after, afterEach, before, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { bindCommands, createCommandRegistry, defineCommands } from "@tk-reawakened/editor-model";
import { connectEditorCommands } from "../dist/editor-commands.js";

type Controller = typeof import("../dist/problems-controller.js");
type Views = typeof import("../dist/problems-view.js");
type Toolkit = typeof import("../dist/command-scope.js");
let act: (callback: () => void | Promise<void>) => Promise<void> | void;
let h: typeof import("preact").h;
let render: typeof import("preact").render;
let controllers: Controller;
let views: Views;
let toolkit: Toolkit;

before(async () => {
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  ({ h, render } = await import("preact"));
  controllers = await import("../dist/problems-controller.js");
  views = await import("../dist/problems-view.js");
  toolkit = await import("../dist/command-scope.js");
});
after(() => GlobalRegistrator.unregister());

let host: HTMLElement | null = null;
afterEach(() => { if (host !== null) render(null, host); host = null; document.body.replaceChildren(); });

const range = (line: number, character: number) => ({ start: { line, character }, end: { line, character: character + 1 } });

const ANSWER = {
  revision: 1,
  files: [
    { uri: "file:///project/Prg/a.prg", path: "Prg/a.prg", diagnostics: [
      { range: range(4, 2), severity: 2, code: "lint/unused-label", message: "The label :spare is never used" },
      { range: range(1, 0), severity: 1, code: "syntax", message: "Expected )" },
    ], bookmarks: [{ line: 0, character: 0, length: 8, name: "Setup" }, { line: 3, character: 2, length: 12, name: "TODO: shop", task: "TODO" }] },
    { uri: "file:///project/Prg/b.prg", path: "Prg/b.prg", diagnostics: [], bookmarks: [] },
    { uri: "file:///elsewhere/c.prg", path: "c.prg", diagnostics: [{ range: range(0, 0), severity: 1, message: "not ours" }], bookmarks: [] },
  ],
};

interface FakeServer {
  readonly lease: () => Promise<import("../dist/problems-controller.js").ProblemsLease>;
  readonly requests: string[];
  leases: number;
  releases: number;
  publish(uri: string, diagnostics: readonly unknown[]): void;
  answer: unknown;
}

function fakeServer(): FakeServer {
  const listeners = new Map<string, (params: unknown) => void>();
  const server: FakeServer = {
    requests: [],
    leases: 0,
    releases: 0,
    answer: ANSWER,
    publish: (uri, diagnostics) => listeners.get("textDocument/publishDiagnostics")?.({ uri, diagnostics }),
    lease: async () => {
      server.leases += 1;
      return {
        ok: true,
        release: () => { server.releases += 1; },
        client: {
          request: async <T,>(method: string) => { server.requests.push(method); return server.answer as T; },
          notify: () => {},
          onNotification: (method: string, handler: (params: unknown) => void) => { listeners.set(method, handler); return () => void listeners.delete(method); },
          capabilities: {},
          uriOf: (path: string) => `file:///project/${path}`,
          onClose: () => () => {},
          dispose: () => {},
        },
      };
    },
  };
  return server;
}

const SHOW_PROBLEMS = defineCommands<Record<string, never>>([
  { id: "view.show.problems", label: "Show Problems", description: "Shows the Problems tab.", category: "View", run: () => {} },
]);

const pathOf = (uri: string): string | null => uri.startsWith("file:///project/") ? uri.slice("file:///project/".length) : null;

const settle = async (): Promise<void> => { for (let index = 0; index < 4; index += 1) await Promise.resolve(); };

test("the server is asked only while active, and released when the tabs close", async () => {
  const server = fakeServer();
  const controller = controllers.createProblemsController({ lease: server.lease, pathOf, open: () => {} });
  equal(controller.getSnapshot().checked, false);
  controller.projectChanged();
  await settle();
  deepEqual(server.requests, [], "a write while no tab is shown asks nothing");
  controller.setActive(true);
  await settle();
  deepEqual(server.requests, [controllers.PROJECT_PROBLEMS_METHOD]);
  const state = controller.getSnapshot();
  equal(state.status, "ready");
  deepEqual(state.files.map((file) => file.path), ["Prg/a.prg", "Prg/b.prg"], "a URI outside the project is dropped");
  equal(state.errors, 1);
  equal(state.warnings, 1);
  controller.setActive(false);
  equal(server.releases, 1);
  equal(controller.getSnapshot().errors, 1, "the last answer is kept for the counts");
  controller.dispose();
});

test("an open file's published diagnostics replace its list until the next check", async () => {
  const server = fakeServer();
  const controller = controllers.createProblemsController({ lease: server.lease, pathOf, open: () => {} });
  controller.setActive(true);
  await settle();
  server.publish("file:///project/Prg/b.prg", [{ range: range(2, 0), severity: 1, message: "Unknown command nope" }]);
  equal(controller.getSnapshot().errors, 2);
  server.publish("file:///project/Prg/a.prg", []);
  equal(controller.getSnapshot().errors, 1);
  equal(controller.getSnapshot().warnings, 0);
  controller.dispose();
});

test("a write while active checks again once writes settle", async () => {
  const server = fakeServer();
  const controller = controllers.createProblemsController({ lease: server.lease, pathOf, open: () => {}, settleMs: 0 });
  controller.setActive(true);
  await settle();
  controller.projectChanged();
  controller.projectChanged();
  await new Promise((resolve) => setTimeout(resolve, 5));
  await settle();
  equal(server.requests.length, 2, "two writes close together are one check");
  controller.dispose();
});

test("no project and a server that does not start are reported, never shown as clean", async () => {
  const server = fakeServer();
  server.answer = { revision: 1, files: [], unavailable: "no running project (.gam) is selected" };
  const none = controllers.createProblemsController({ lease: server.lease, pathOf, open: () => {} });
  none.setActive(true);
  await settle();
  equal(none.getSnapshot().status, "unavailable");
  equal(none.getSnapshot().message, "no running project (.gam) is selected");
  none.dispose();
  const failed = controllers.createProblemsController({ lease: async () => ({ ok: false, message: "The language server did not start: worker refused." }), pathOf, open: () => {} });
  failed.setActive(true);
  await settle();
  equal(failed.getSnapshot().status, "unavailable");
  equal(failed.getSnapshot().message, "The language server did not start: worker refused.");
  failed.dispose();
});

function mountWith(element: unknown, context: { tasksOnly: boolean; refreshed: number }): HTMLElement {
  host = document.createElement("div");
  document.body.append(host);
  const registry = createCommandRegistry([
    ...bindCommands(views.PROBLEMS_COMMANDS, () => ({
      locationAvailable: "Focus a problem or bookmark row to choose it.",
      openLocation: () => {},
      available: true as const,
      refresh: () => { context.refreshed += 1; },
      tasksOnly: context.tasksOnly,
      toggleTasksOnly: () => { context.tasksOnly = !context.tasksOnly; },
    })),
    ...bindCommands(SHOW_PROBLEMS, () => ({})),
  ]);
  render(h(toolkit.CommandProvider, { commands: registry }, element as never), host);
  return host;
}

test("Problems groups by file, orders by line, filters, and opens the program at a one-based position", async () => {
  const server = fakeServer();
  const opened: [string, number, number][] = [];
  const controller = controllers.createProblemsController({ lease: server.lease, pathOf, open: (...where) => { opened.push(where); } });
  controller.setActive(true);
  await settle();
  const context = { tasksOnly: false, refreshed: 0 };
  let root!: HTMLElement;
  await act(() => { root = mountWith(h(views.ProblemsView, { controller }), context); });
  const groups = [...root.querySelectorAll(".tkr-problems-group")];
  equal(groups.length, 1, "a file with no problems is not listed");
  equal(groups[0]!.querySelector(".tkr-problems-count")!.textContent, "2");
  const rows = [...root.querySelectorAll<HTMLButtonElement>(".tkr-problems-row")];
  deepEqual(rows.map((row) => row.dataset.command), ["problems.openLocation", "problems.openLocation"]);
  deepEqual(rows.map((row) => row.dataset.severity), ["error", "warning"]);
  equal(rows[0]!.getAttribute("aria-label"), "Error: Expected ) (syntax), Prg/a.prg line 2, column 1");
  equal(root.querySelector(".tkr-problems-summary")!.textContent, "1 error, 1 warning");
  await act(() => { rows[1]!.click(); });
  deepEqual(opened, [["Prg/a.prg", 5, 3]]);
  const filter = root.querySelector<HTMLInputElement>(".tkr-problems-filter")!;
  await act(() => { filter.value = "UNUSED"; filter.dispatchEvent(new Event("input", { bubbles: true })); });
  equal(root.querySelectorAll(".tkr-problems-row").length, 1);
  await act(() => { filter.value = "nothing like this"; filter.dispatchEvent(new Event("input", { bubbles: true })); });
  equal(root.querySelector(".tkr-problems-empty")!.textContent, "No problems match the filter.");
  controller.dispose();
});

test("the palette disables location opening until a problem row gives it a target", async () => {
  const server = fakeServer();
  const opened: [string, number, number][] = [];
  const controller = controllers.createProblemsController({ lease: server.lease, pathOf, open: (...where) => { opened.push(where); } });
  controller.setActive(true);
  await settle();

  host = document.createElement("div");
  document.body.append(host);
  const panelCommands = createCommandRegistry(bindCommands(views.PROBLEMS_COMMANDS, () => ({
    locationAvailable: "Focus a problem or bookmark row to choose it.",
    openLocation: () => {},
    available: true as const,
    refresh: () => {},
    tasksOnly: false,
    toggleTasksOnly: () => {},
  })));
  const palette = createCommandRegistry();
  await act(() => {
    render(h(toolkit.CommandScope, { commands: panelCommands, as: "div", class: "tkr-problems-panel" },
      h(views.ProblemsView, { controller })), host!);
  });
  const disconnect = connectEditorCommands(host!, palette);
  try {
    const rows = [...host.querySelectorAll<HTMLButtonElement>(".tkr-problems-row")];
    equal(rows.length, 2);
    equal(rows[0]!.dataset.command, "problems.openLocation");
    equal(rows[1]!.dataset.command, "problems.openLocation");
    await act(() => { host!.querySelector<HTMLInputElement>(".tkr-problems-filter")!.focus(); });
    const noTarget = palette.getCommands().find((command) => command.id === "problems.openLocation");
    ok(noTarget, "the action stays discoverable while the Problems panel has focus");
    equal(noTarget.disabled, true, "without a focused row the palette must not silently choose the first row");
    equal(noTarget.disabledReason, "Focus a problem or bookmark row to choose it.");
    await act(() => { palette.execute("problems.openLocation"); });
    deepEqual(opened, [], "a disabled command with no target does not open any program");

    await act(() => { rows[1]!.focus(); });
    const focusedTarget = palette.getCommands().find((command) => command.id === "problems.openLocation");
    ok(focusedTarget);
    equal(focusedTarget.label, "Open: Warning: The label :spare is never used (lint/unused-label), Prg/a.prg line 5, column 3");
    equal(focusedTarget.disabled, undefined);
    await act(() => { palette.execute("problems.openLocation"); });
    deepEqual(opened, [["Prg/a.prg", 5, 3]], "the focused row supplies the exact file position");
  } finally {
    disconnect();
    controller.dispose();
  }
});

test("Bookmarks lists comments with task tags and can show only tasks", async () => {
  const server = fakeServer();
  const controller = controllers.createProblemsController({ lease: server.lease, pathOf, open: () => {} });
  controller.setActive(true);
  await settle();
  const context = { tasksOnly: false, refreshed: 0 };
  let root!: HTMLElement;
  await act(() => { root = mountWith(h(views.BookmarksView, { controller, tasksOnly: false }), context); });
  const rows = [...root.querySelectorAll<HTMLButtonElement>(".tkr-problems-row")];
  deepEqual(rows.map((row) => row.dataset.command), ["problems.openLocation", "problems.openLocation"]);
  deepEqual(rows.map((row) => row.getAttribute("aria-label")), ["Bookmark: Setup, Prg/a.prg line 1", "TODO task: TODO: shop, Prg/a.prg line 4"]);
  equal(root.querySelector(".tkr-problems-summary")!.textContent, "1 task");
  await act(() => { render(null, root); root = mountWith(h(views.BookmarksView, { controller, tasksOnly: true }), context); });
  equal(root.querySelectorAll(".tkr-problems-row").length, 1);
  ok(root.querySelector('[data-command="bookmarks.tasksOnly"]')?.getAttribute("aria-pressed") === "true");
  controller.dispose();
});

test("the counts appear once a check has run and show Problems", async () => {
  const server = fakeServer();
  const controller = controllers.createProblemsController({ lease: server.lease, pathOf, open: () => {} });
  const context = { tasksOnly: false, refreshed: 0 };
  let root!: HTMLElement;
  await act(() => { root = mountWith(h(views.ProblemsCounts, { controller }), context); });
  equal(root.querySelector(".tkr-problems-counts"), null);
  controller.setActive(true);
  await act(settle);
  equal(root.querySelector(".tkr-problems-counts")?.getAttribute("aria-label"), "Problems: 1 error, 1 warning");
  controller.dispose();
});

test("an answer from before the host's first snapshot is asked again, not shown as no project", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const server = fakeServer();
  server.answer = { revision: -1, files: [], unavailable: "no running project (.gam) is selected" };
  const controller = controllers.createProblemsController({ lease: server.lease, pathOf, open: () => {} });
  controller.setActive(true);
  await settle();
  equal(controller.getSnapshot().status, "checking");
  server.answer = ANSWER;
  t.mock.timers.tick(250);
  await settle();
  equal(server.requests.length, 2);
  equal(controller.getSnapshot().status, "ready");
  equal(controller.getSnapshot().errors, 1);
  controller.dispose();
});

test("a change of game forgets the other game's list and checks the new one", async () => {
  const server = fakeServer();
  const games: (string | null)[] = [];
  const controller = controllers.createProblemsController({ lease: (main) => { games.push(main); return server.lease(); }, pathOf, open: () => {} });
  controller.setMain("Main/a.gam");
  controller.setActive(true);
  await settle();
  equal(controller.getSnapshot().checked, true);
  controller.setMain("Main/b.gam");
  equal(controller.getSnapshot().checked, false);
  await settle();
  deepEqual(games, ["Main/a.gam", "Main/b.gam"]);
  equal(server.releases, 1);
  equal(controller.getSnapshot().status, "ready");
  controller.dispose();
});

test("the command palette does not choose a problem until its row is focused", async () => {
  const server = fakeServer();
  const opened: [string, number, number][] = [];
  const controller = controllers.createProblemsController({ lease: server.lease, pathOf, open: (...where) => { opened.push(where); } });
  controller.setActive(true);
  await settle();

  host = document.createElement("div");
  document.body.append(host);
  const panelCommands = createCommandRegistry(bindCommands(views.PROBLEMS_COMMANDS, () => ({
    available: true as const,
    locationAvailable: "Focus a problem or bookmark row to choose it.",
    openLocation: () => {},
    refresh: () => {},
    tasksOnly: false,
    toggleTasksOnly: () => {},
  })));
  const palette = createCommandRegistry();
  await act(() => {
    render(h(toolkit.CommandScope, { commands: panelCommands, as: "div", class: "tkr-problems-panel" },
      h(views.ProblemsView, { controller })), host!);
  });
  const disconnect = connectEditorCommands(host!, palette);
  try {
    const rows = [...host.querySelectorAll<HTMLButtonElement>(".tkr-problems-row")];
    equal(rows.length, 2);
    equal(rows[0]!.dataset.command, "problems.openLocation");
    equal(rows[1]!.dataset.command, "problems.openLocation");

    await act(() => { host!.querySelector<HTMLInputElement>(".tkr-problems-filter")!.focus(); });
    const noTarget = palette.filter("> open").find((command) => command.id === "problems.openLocation");
    ok(noTarget, "the location action remains discoverable while the panel has focus");
    equal(noTarget.disabled, true, "without a focused row the palette must not silently choose its first sibling");
    equal(noTarget.disabledReason, "Focus a problem or bookmark row to choose it.");
    await act(() => { palette.execute("problems.openLocation"); });
    deepEqual(opened, [], "the command does not open any program without a selected row");

    await act(() => { rows[1]!.focus(); });
    const focusedTarget = palette.filter("> spare").find((command) => command.id === "problems.openLocation");
    ok(focusedTarget);
    equal(palette.filter("> open").filter((command) => command.id === "problems.openLocation").length, 1);
    equal(focusedTarget.label, "Open: Warning: The label :spare is never used (lint/unused-label), Prg/a.prg line 5, column 3");
    equal(focusedTarget.disabled, undefined);
    await act(() => { palette.execute("problems.openLocation"); });
    deepEqual(opened, [["Prg/a.prg", 5, 3]], "the focused row supplies the exact file position");
  } finally {
    disconnect();
    controller.dispose();
  }
});

test("project symbols map to paths and kinds, skip other files, wait briefly for a first snapshot and release the lease (#5219)", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const server = fakeServer();
  const controller = controllers.createProblemsController({ lease: server.lease, pathOf, open: () => {} });
  const symbol = (name: string, kind: number, uri: string, line: number) => ({ name, kind, location: { uri, range: range(line, 9) } });
  server.answer = [];
  const answered = controller.symbols("help");
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await settle();
    t.mock.timers.tick(250);
  }
  server.answer = [
    symbol("helper", 12, "file:///project/Prg/lib.prg", 1),
    symbol("Shop", 5, "file:///project/Prg/shop.prg", 4),
    symbol("spot", 20, "file:///project/Prg/lib.prg", 7),
    symbol("outside", 12, "file:///elsewhere/x.prg", 0),
    symbol("variable", 13, "file:///project/Prg/lib.prg", 2),
  ];
  await settle();
  t.mock.timers.tick(250);
  const answer = await answered;
  deepEqual(answer, { ok: true, symbols: [
    { name: "helper", kind: "function", path: "Prg/lib.prg", line: 1, character: 9 },
    { name: "Shop", kind: "class", path: "Prg/shop.prg", line: 4, character: 9 },
    { name: "spot", kind: "label", path: "Prg/lib.prg", line: 7, character: 9 },
  ] });
  deepEqual(server.requests, [controllers.PROJECT_SYMBOLS_METHOD, controllers.PROJECT_SYMBOLS_METHOD, controllers.PROJECT_SYMBOLS_METHOD]);
  equal(server.releases, 1, "the lease is returned once the answer is in");
  controller.dispose();
});
