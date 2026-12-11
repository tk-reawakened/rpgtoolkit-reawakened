// The shared document status markup (#2495): the same read-only note, save state and conflict group the settings, board
// and tile-bitmap views used to copy, proved once for every state they render.
import { after, afterEach, before, test } from "node:test";
import { equal, ok } from "node:assert/strict";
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
