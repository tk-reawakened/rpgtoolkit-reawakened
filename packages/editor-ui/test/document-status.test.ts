// The shared document status markup (#2495): the same read-only note, save state and conflict group the settings, board
// and tile-bitmap views used to copy, proved once for every state they render.
import { after, afterEach, before, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { bindCommands, createCommandRegistry, defineCommands, type CommandSet } from "@tk-reawakened/editor-model";

type Status = typeof import("../dist/document-status.js");
type Toolkit = typeof import("../dist/command-scope.js");
let act: (callback: () => void | Promise<void>) => Promise<void> | void;
let h: typeof import("preact").h;
let render: typeof import("preact").render;
let status: Status;
let toolkit: Toolkit;

before(async () => {
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  ({ h, render } = await import("preact"));
  status = await import("../dist/document-status.js");
  toolkit = await import("../dist/command-scope.js");
});
after(() => GlobalRegistrator.unregister());

let host: HTMLElement | null = null;
afterEach(() => { if (host !== null) render(null, host); host = null; document.body.replaceChildren(); });

const calls: string[] = [];
const conflictCommands: CommandSet<Record<string, never>> = defineCommands<Record<string, never>>([
  { id: "probe.review", label: "Review conflict", description: "Show the choices again.", category: "File", run: () => { calls.push("review"); } },
  { id: "probe.keep", label: "Keep my version", description: "Keep this version.", category: "File", run: () => { calls.push("keep"); } },
  { id: "probe.reload", label: "Use the version on disk", description: "Reload.", category: "File", run: () => { calls.push("reload"); } },
  { id: "probe.cancel", label: "Cancel", description: "Hide the choices.", category: "File", run: () => { calls.push("cancel"); } },
]);
const ids = { review: "probe.review", keep: "probe.keep", reload: "probe.reload", cancel: "probe.cancel" };
const registry = createCommandRegistry(bindCommands(conflictCommands, () => ({})));

function mount(element: unknown): HTMLElement {
  host = document.createElement("div");
  document.body.append(host);
  render(h(toolkit.CommandProvider, { commands: registry }, element as never), host);
  return host;
}

function conflict(overrides: Record<string, unknown> = {}): unknown {
  return h(status.DocumentConflictGroup, {
    prefix: "tkr-probe",
    message: "This file changed on disk.",
    externalTitle: "Other title",
    dismissed: false,
    resolveError: null,
    canReload: true,
    autoSave: false,
    commands: ids,
    ...overrides,
  });
}

test("the read-only note names the reason and the editor's own class", () => {
  const root = mount(h(status.DocumentReadOnlyNote, { prefix: "tkr-probe", readOnly: { code: "history-preview", message: "This is an older copy." } }));
  const note = root.querySelector<HTMLElement>(".tkr-probe-readonly");
  ok(note !== null);
  equal(note.getAttribute("role"), "note");
  equal(note.textContent, "Read only: This is an older copy.");
  equal(mount(h(status.DocumentReadOnlyNote, { prefix: "tkr-probe", readOnly: null })).textContent, "");
});

test("the save state says saving, unsaved or saved, and can be a phrase inside a status bar", () => {
  for (const [saving, dirty, text] of [[true, false, "Saving…"], [false, true, "Unsaved changes"], [false, false, "All changes saved"]] as const) {
    const root = mount(h(status.DocumentSaveState, { prefix: "tkr-probe", stateId: "probe-state", saving, dirty }));
    const line = root.querySelector<HTMLElement>(".tkr-probe-state");
    ok(line !== null);
    equal(line.id, "probe-state");
    equal(line.getAttribute("role"), "status");
    equal(line.textContent, text);
  }
  const inline = mount(h(status.DocumentSaveState, { prefix: "tkr-probe", saving: false, dirty: true, as: "span" }));
  equal(inline.querySelector(".tkr-probe-state")?.tagName, "SPAN");
});

test("the conflict group shows every state the copied markup showed", () => {
  calls.length = 0;
  const root = mount(conflict());
  const group = root.querySelector<HTMLElement>(".tkr-probe-conflict");
  ok(group !== null);
  equal(group.getAttribute("role"), "group");
  equal(group.getAttribute("aria-label"), "Changed on disk");
  equal(root.querySelector("[role=alert]")?.textContent, "This file changed on disk.");
  equal((root.querySelector(".tkr-probe-compare") as HTMLElement | null)?.tagName ?? "undefined", "undefined");
  ok(root.querySelector(".tkr-probe-review") === null);
  equal(root.querySelector(".tkr-probe-keep")?.textContent?.trim(), "Keep my version");
  ok(root.querySelector(".tkr-probe-reload") !== null);
  equal(root.querySelector(".tkr-probe-cancel")?.textContent?.trim(), "Cancel");
  ok(root.querySelector(".tkr-probe-host-note") === null);

  act(() => { root.querySelector<HTMLButtonElement>(".tkr-probe-keep")!.click(); });
  equal(calls.join(","), "keep", "the button runs the view's registered command");
});

test("a dismissed conflict offers only Review conflict, and Review brings the choices back", () => {
  calls.length = 0;
  const root = mount(conflict({ dismissed: true }));
  ok(root.querySelector(".tkr-probe-keep") === null);
  ok(root.querySelector(".tkr-probe-cancel") === null);
  ok(root.querySelector(".tkr-probe-review") !== null);
  act(() => { root.querySelector<HTMLButtonElement>(".tkr-probe-review")!.click(); });
  equal(calls.join(","), "review");
});

test("a host that cannot reload says so; a reload choice needs the disk version's title", () => {
  const blocked = mount(conflict({ canReload: false }));
  ok(blocked.querySelector(".tkr-probe-reload") === null);
  ok(blocked.querySelector(".tkr-probe-host-note") !== null);
  const untitled = mount(conflict({ externalTitle: null }));
  ok(untitled.querySelector(".tkr-probe-reload") === null);
  ok(untitled.querySelector(".tkr-probe-host-note") === null);
  equal(untitled.querySelector(".tkr-probe-keep")?.textContent?.trim(), "Keep my version");
});

test("the auto-save host changes only the keep label, and a resolve error is reported", () => {
  const root = mount(conflict({ autoSave: true, resolveError: "The file could not be reloaded." }));
  equal(root.querySelector(".tkr-probe-keep")?.textContent?.trim(), "Save my version");
  equal(root.querySelector(".tkr-probe-error")?.textContent, "The file could not be reloaded.");
});

test("a view that registers the conflict commands beside the group gets its own scope", () => {
  calls.length = 0;
  const root = mount(status.DocumentConflictGroup({
    prefix: "tkr-probe",
    message: "This file changed on disk.",
    externalTitle: "Other title",
    dismissed: false,
    resolveError: null,
    canReload: true,
    autoSave: false,
    commands: ids,
    scope: registry,
  }) as never);
  ok(root.querySelector(".tkr-probe-conflict[data-tkr-command-scope]") !== null, "the group is the command scope");
  act(() => { root.querySelector<HTMLButtonElement>(".tkr-probe-reload")!.click(); });
  equal(calls.join(","), "reload");
});

const short = (reason: true | string): true | string => {
  if (reason !== true) ok(reason.split(" ").length <= 4 && !reason.endsWith("."), `"${reason}" is short`);
  return reason;
};

test("Save names what is in the way, and a disk conflict is not called an unchanged file (#5306)", () => {
  const base = { readOnly: false, saving: false, conflict: false, dirty: true };
  equal(status.saveReason(base), true);
  deepEqual([{ dirty: false }, { conflict: true }, { conflict: true, dirty: false }, { saving: true }, { readOnly: true }].map((change) => short(status.saveReason({ ...base, ...change }))),
    ["No unsaved changes", "Resolve conflict first", "Resolve conflict first", "Save in progress", "File read only"]);
});

test("Use the version on disk is called unavailable only on a host that cannot do it (#5306)", () => {
  const base = { conflict: { kind: "changed" as const, externalTitle: "Theirs" }, dismissed: false, busy: false, canReload: true };
  equal(status.reloadReason(base), true);
  deepEqual([{ conflict: null }, { conflict: null, canReload: false }, { busy: true }, { dismissed: true }, { canReload: false }, { conflict: { kind: "deleted" as const, externalTitle: null } }, { conflict: { kind: "changed" as const, externalTitle: null } }]
    .map((change) => short(status.reloadReason({ ...base, ...change }))),
  ["No disk conflict", "No disk conflict", "Resolving conflict", "Review conflict first", "Reload unavailable here", "File missing on disk", "Disk version unreadable"]);
});

test("a tile's destination and a brush name what to do first (#5306)", async () => {
  const { tileDestinationReason } = await import("../dist/tileset-art-view.js");
  const { brushSaveReason } = await import("../dist/tileset-sheet-view.js");
  const tile = { available: true, hasTiles: true, hasCanvas: true, saving: false, onTile: true, selected: true, previewing: false, choosingImage: false, conflict: false, readOnly: false, canPaint: true };
  equal(tileDestinationReason(tile), true);
  deepEqual([{ available: false }, { onTile: false }, { selected: false }, { previewing: true }, { choosingImage: true }, { conflict: true, canPaint: false }, { readOnly: true, onTile: false, canPaint: false }, { hasTiles: false, selected: false }, { hasCanvas: false, canPaint: false }, { saving: true, canPaint: false }, { canPaint: false }]
    .map((change) => short(tileDestinationReason({ ...tile, ...change }))),
  ["Saving unavailable here", "Open tile first", "Select tile first", "Finish preview first", "Choosing image", "Resolve conflict first", "Tileset not editable", "No tiles yet", "Pixel canvas unavailable", "Save in progress", "Edit in progress"]);
  const brush = { enabled: true, saving: false, available: true, sheet: true, loaded: true, selected: true, named: true };
  equal(brushSaveReason(brush), true);
  deepEqual([{ enabled: false }, { saving: true }, { available: false }, { sheet: false, loaded: false }, { loaded: false }, { selected: false, named: false }, { named: false }]
    .map((change) => short(brushSaveReason({ ...brush, ...change }))),
  ["Tileset not editable", "Saving brush", "Brush saving unavailable", "Choose sheet layout", "Sheet not loaded", "Select cells first", "Name brush first"]);
});

test("Set as Initial Board blames the game only when there is none (#5306)", async () => {
  const { setInitialReason } = await import("../dist/board-properties-view.js");
  const base = { disabled: false, hasGame: true, open: true };
  equal(setInitialReason(base), true);
  deepEqual([{ hasGame: false }, { disabled: true }, { open: false }].map((change) => short(setInitialReason({ ...base, ...change }))),
    ["No editable game", "Board not editable", "Open settings first"]);
});

test("Reveal Selected Layer tells a missing selection from the current layer (#5306)", async () => {
  const { boardOutlineCommandContext } = await import("../dist/board-scene-outline.js");
  const reason = (selection: object | null, layer: number): true | string => short(boardOutlineCommandContext(
    { vectors: [{ layer }], layers: 2 } as never, { objectSelection: selection, layer: 0, overlap: [] } as never, {} as never, () => null).canRevealSelectedLayer);
  const first = { kind: "vectors", index: 0 };
  deepEqual([reason(null, 1), reason(first, 1), reason(first, 3), reason(first, 2)], ["Select object first", "Layer already current", "Layer not found", true]);
});

test("under a tab the line is left out, except for text the tab does not count (#5022)", async () => {
  const { TabShowsState } = await import("../dist/save-state.js");
  const line = (state: { readonly saving: boolean; readonly dirty: boolean; readonly held?: boolean }, tab: boolean): string => {
    const el = mount(h(TabShowsState.Provider, { value: tab }, h(status.DocumentSaveState, { prefix: "tkr-probe", stateId: "probe", ...state })));
    const text = el.querySelector("#probe")?.textContent ?? "missing";
    render(null, el);
    return text;
  };
  equal(line({ saving: false, dirty: true }, true), "");
  equal(line({ saving: false, dirty: false }, true), "");
  equal(line({ saving: false, dirty: true, held: true }, true), "");
  equal(line({ saving: false, dirty: false, held: true }, true), "Unsaved changes");
  equal(line({ saving: true, dirty: true }, true), "Saving…");
  equal(line({ saving: false, dirty: false, held: true }, false), "Unsaved changes");
  equal(line({ saving: false, dirty: false }, false), "All changes saved");
});
