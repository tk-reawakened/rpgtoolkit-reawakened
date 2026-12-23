// The History panel (ADR 0022 D12.6, D12.10) over a real workspace, real documents and the memory host, rendered under the
// DOM shim. Assertions are on what a creator sees and on the bytes in the project.
import { setImmediate as yieldTurn } from "node:timers/promises";
import { after, before, test } from "node:test";
import { deepEqual, equal, match, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { createDocumentWorkspace, createTilesetCurationSession, type AnyDocument, type DocumentWorkspace } from "@tk-reawakened/editor-model";
import { tilesetDetail, writeTileset } from "@tk-reawakened/core";
import { platformOk, type ScmService } from "@tk-reawakened/platform-services";
import type { OpenCurationReview } from "../src/curation-history.ts";
import { createMemoryPlatformServices, type MemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import type { ViewDocument } from "../src/mount.ts";
import { exampleMain, titleOf } from "./fixtures.ts";

const PATH = "Main/example.gam";

type Mount = typeof import("@tk-reawakened/editor-ui").mount;
type MountHistory = typeof import("@tk-reawakened/editor-ui").mountHistory;
let act: (callback: () => void | Promise<void>) => Promise<void> | void;
let mount: Mount;
let mountHistory: MountHistory;

before(async () => {
  GlobalRegistrator.register();
  // A view may schedule a frame for layout; this DOM shim has none, so a frame is one loop turn (no duration).
  const frame = (callback: FrameRequestCallback): number => Number(setImmediate(() => callback(performance.now())));
  for (const target of [globalThis, (globalThis as { window?: object }).window].filter((value): value is object => value !== undefined)) {
    Object.assign(target, { requestAnimationFrame: frame, cancelAnimationFrame: (): void => {} });
  }
  ({ act } = await import("preact/test-utils"));
  ({ mount, mountHistory } = await import("@tk-reawakened/editor-ui"));
});

after(() => {
  GlobalRegistrator.unregister();
  // A view disposed by the shim's teardown may still schedule a frame; it is one loop turn either way.
  Object.assign(globalThis, { requestAnimationFrame: (callback: FrameRequestCallback) => Number(setImmediate(() => callback(performance.now()))), cancelAnimationFrame: (): void => {} });
});

// Web Crypto answers on a later event-loop turn than a microtask, so waiting yields to the loop until the state the
// assertion needs is there (no timer, no guessed duration); a state that never arrives fails with the page.
async function settleUntil(check: () => boolean, what: string, maxTurns = 20_000): Promise<void> {
  for (let turn = 0; turn < maxTurns; turn += 1) {
    if (check()) return;
    await act(async () => { await yieldTurn(); });
  }
  throw new Error(`waited for ${what} and it never appeared; page: ${document.body.textContent ?? ""}`);
}

const settle = (): Promise<void> => settleUntil(() => true, "nothing");

const buttonWithOrNull = (root: HTMLElement, text: string): HTMLButtonElement | null =>
  [...root.querySelectorAll("button")].find((candidate) => candidate.textContent?.includes(text)) ?? null;

const buttonWith = (root: HTMLElement, text: string): HTMLButtonElement => {
  const found = buttonWithOrNull(root, text);
  if (found === null) throw new Error(`no button with "${text}" in: ${root.textContent}`);
  return found;
};

async function clickRow(root: HTMLElement, text: string): Promise<void> {
  const row = [...root.querySelectorAll("ol[aria-label='History entries'] button")].find((candidate) => candidate.textContent?.includes(text));
  if (row === undefined) throw new Error(`no timeline row with "${text}"`);
  await act(() => { (row as HTMLButtonElement).click(); });
  await settleUntil(() => (row as HTMLButtonElement).getAttribute("aria-pressed") === "true", `row "${text}" to be selected`);
}

async function click(root: HTMLElement, text: string, appeared: () => boolean): Promise<void> {
  await act(() => { buttonWith(root, text).click(); });
  await settleUntil(appeared, `"${text}" to take effect`);
}

interface Fixture {
  readonly host: MemoryPlatformServices;
  readonly workspace: DocumentWorkspace;
  readonly document: AnyDocument;
  readonly el: HTMLElement;
}

async function setUp(policy: Partial<{ mergeWindowMs: number; autoFloorMs: number; warnBytes: number; maxCoveredBytes: number }> = {}): Promise<Fixture> {
  const host = createMemoryPlatformServices({ files: { [PATH]: exampleMain(9) } });
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: host, historyPolicy: () => ({ mergeWindowMs: 0, autoFloorMs: 1000, warnBytes: 1 << 30, maxCoveredBytes: 1 << 20, ...policy }) });
  const opened = await workspace.open(PATH);
  if (!opened.ok) throw new Error("open failed");
  const el = document.createElement("div");
  document.body.append(el);
  return { host, workspace, document: opened.document, el };
}

function show(fixture: Fixture & { readonly activePath?: string }, scm?: ScmService): void {
  void act(() => {
    mountHistory(fixture.el, {
      workspace: fixture.workspace,
      files: fixture.host.fs,
      activePath: fixture.activePath ?? PATH,
      ...(scm === undefined ? {} : { scm }),
      mountPreview: (element, preview: AnyDocument) => mount(element, { nativeRegionBrushAuthoring: null, document: preview as unknown as ViewDocument, services: fixture.host }),
    });
  });
}

test("a creator browses a document's history, previews a saved version in the same editor read-only, restores it and takes the restore back", async () => {
  const fixture = await setUp();
  const original = titleOf(exampleMain(9));
  for (const title of ["First draft", "Second draft"]) {
    ok(fixture.document.apply({ type: "set-game-title", title }).ok);
    ok((await fixture.document.save("manual")).ok);
  }
  show(fixture);
  await settleUntil(() => fixture.el.querySelectorAll("ol[aria-label='History entries'] button").length === 3, "the three entries");

  match(fixture.el.querySelector("[data-history-location]")?.textContent ?? "", /\.tkr-history folder/, "it says where history lives");
  const rows = [...fixture.el.querySelectorAll("ol[aria-label='History entries'] button")];
  equal(rows.length, 3, "the original, then the two saves, newest first");
  match(rows[0]!.textContent ?? "", /saved/);
  match(rows[2]!.textContent ?? "", /checkpoint/);

  await clickRow(fixture.el, "checkpoint");
  await settleUntil(() => (fixture.el.querySelector(".tkr-history-preview-editor")?.children.length ?? 0) > 0, "the preview editor");
  const preview = fixture.el.querySelector(".tkr-history-preview-editor");
  ok(preview !== null && preview.children.length > 0, `the same editor is mounted over the saved bytes; page: ${fixture.el.textContent}`);
  const titleField = [...fixture.el.querySelectorAll("input")].find((input) => input.value === original);
  ok(titleField !== undefined, `the preview shows the original title; page: ${fixture.el.textContent}`);
  ok(titleField.disabled || titleField.readOnly || /read-only|read only/i.test(preview.textContent ?? ""), "the preview cannot be edited");
  equal(titleOf(fixture.host.bytesOf(PATH)!), "Second draft", "previewing wrote nothing");

  await click(fixture.el, "Restore this version", () => buttonWith(fixture.el, "Confirm restore") !== undefined);
  ok(buttonWith(fixture.el, "Confirm restore") !== undefined, "restore asks first");
  equal(titleOf(fixture.host.bytesOf(PATH)!), "Second draft", "asking changed nothing");
  await click(fixture.el, "Confirm restore", () => titleOf(fixture.host.bytesOf(PATH)!) === original);
  equal(titleOf(fixture.host.bytesOf(PATH)!), original, "the project holds the restored version");
  await settleUntil(() => /Main\/example\.gam: restored/.test(fixture.el.textContent ?? ""), "the per-file restore report");
  match(fixture.el.textContent ?? "", /Restore report/);
  match(fixture.el.textContent ?? "", /nothing here is all-or-nothing/);

  await click(fixture.el, "Undo this restore", () => titleOf(fixture.host.bytesOf(PATH)!) === "Second draft");
  equal(titleOf(fixture.host.bytesOf(PATH)!), "Second draft", "a restore is itself restorable");
});

test("compare shows two saved versions side by side, and the comparison is read-only", async () => {
  const fixture = await setUp();
  ok(fixture.document.apply({ type: "set-game-title", title: "Other" }).ok);
  ok((await fixture.document.save("manual")).ok);
  show(fixture);
  await settleUntil(() => fixture.el.querySelectorAll("ol[aria-label='History entries'] button").length === 2, "the two entries");
  await clickRow(fixture.el, "saved");
  await settleUntil(() => fixture.el.querySelector("select[aria-label='Compare with']") !== null, "the preview and its comparison choices");
  const select = fixture.el.querySelector<HTMLSelectElement>("select[aria-label='Compare with']");
  ok(select !== null);
  await act(() => { select.value = "current"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await settleUntil(() => fixture.el.querySelectorAll(".tkr-history-preview").length === 2, "the second preview");
  match(fixture.el.textContent ?? "", /Compared with the file as it is now/, "the second pane names what it compares");
  equal(fixture.el.querySelector("[aria-label='Line comparison']"), null, "a binary game file is never shown as a line diff (D12.10 item 13)");
  equal(fixture.el.querySelectorAll(".tkr-history-preview").length, 2, "two read-only editors side by side");
});

const OTHER = "Main/other.gam";

// These compare DOM lookups with === null: a failing equal() on a node prints the whole tree, which takes over a minute.
test("switching documents drops the chosen version, its confirmation and its rows, so nothing acts on the last document (#5271)", async (t) => {
  const fixture = await setUp();
  t.after(() => { fixture.el.remove(); fixture.workspace.dispose(); });
  ok((await fixture.host.fs.write(OTHER, exampleMain(9))).ok);
  await fixture.workspace.history.keep(PATH, exampleMain(9), "before-run");
  await fixture.workspace.history.keep(OTHER, exampleMain(9), "before-delete");
  show(fixture);
  await settleUntil(() => buttonWithOrNull(fixture.el, "before a run") !== null, "the first document's entry");
  await clickRow(fixture.el, "before a run");
  await click(fixture.el, "Delete from history", () => buttonWithOrNull(fixture.el, "Confirm delete") !== null);

  show({ ...fixture, activePath: OTHER });
  ok(buttonWithOrNull(fixture.el, "before a run") === null, "the last document's rows cannot be chosen while the next timeline loads");
  ok(fixture.el.querySelector(".tkr-history-actions") === null, "no restore or delete is offered");
  ok(fixture.el.querySelector(".tkr-history-preview") === null, "the old preview is gone");
  await settleUntil(() => buttonWithOrNull(fixture.el, "before a delete") !== null, "the second document's entry");
  ok(fixture.el.querySelector("ol[aria-label='History entries'] [aria-pressed='true']") === null);
  equal((await fixture.workspace.history.documentTimeline(PATH)).length, 1, "nothing was deleted");
});

test("a preview that arrives after the document changed is not shown (#5271)", async (t) => {
  const fixture = await setUp();
  t.after(() => { fixture.el.remove(); fixture.workspace.dispose(); });
  await fixture.workspace.history.keep(PATH, exampleMain(9), "before-run");
  const store = fixture.workspace.history;
  const preview = store.preview.bind(store);
  let release = (): void => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  let answered = false;
  store.preview = async (id) => { await held; const result = await preview(id); answered = true; return result; };
  show(fixture);
  await settleUntil(() => buttonWithOrNull(fixture.el, "before a run") !== null, "the entry");
  await clickRow(fixture.el, "before a run");
  show({ ...fixture, activePath: OTHER });
  release();
  await settleUntil(() => answered, "the late preview");
  await settle();
  await act(async () => { await yieldTurn(); });
  ok(fixture.el.querySelector(".tkr-history-preview") === null);
  ok(fixture.el.querySelector("select[aria-label='Compare with']") === null);
});

/** Hold a method's answers until released, so a test can change the selection first. */
function hold(owner: object, name: string, answer?: () => unknown): { release(): Promise<void> } {
  const target = owner as Record<string, (...args: unknown[]) => Promise<unknown>>;
  const original = target[name]!.bind(owner);
  let release = (): void => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  let settled = (): void => {};
  const done = new Promise<void>((resolve) => { settled = resolve; });
  target[name] = async (...args) => {
    await held;
    try { return answer === undefined ? await original(...args) : answer(); } finally { settled(); }
  };
  return { release: async () => { release(); await act(async () => { await done; await yieldTurn(); await yieldTurn(); }); } };
}

/** Two saved versions of the document and one of another, chosen in Project so both can be selected. */
async function twoVersions(t: { after(done: () => void): void }): Promise<Fixture> {
  const fixture = await setUp();
  t.after(() => { fixture.el.remove(); fixture.workspace.dispose(); });
  await fixture.workspace.history.keep(PATH, exampleMain(9), "before-run");
  await fixture.workspace.history.keep(OTHER, exampleMain(9), "before-delete");
  show(fixture);
  await click(fixture.el, "Project", () => buttonWithOrNull(fixture.el, "before a delete") !== null);
  await clickRow(fixture.el, "before a run");
  return fixture;
}
const statusOf = (fixture: Fixture): string => [...fixture.el.querySelectorAll(".tkr-history > [role=status]")].map((item) => item.textContent).join(" ");

test("a comparison that arrives after another version was chosen is not shown (#5284)", async (t) => {
  const fixture = await twoVersions(t);
  await settleUntil(() => fixture.el.querySelector("select[aria-label='Compare with']") !== null, "the comparison choice");
  const late = hold(fixture.host.fs, "read");
  const select = fixture.el.querySelector<HTMLSelectElement>("select[aria-label='Compare with']")!;
  await act(() => { select.value = "current"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await clickRow(fixture.el, "before a delete");
  await late.release();
  await settleUntil(() => fixture.el.querySelectorAll(".tkr-history-preview").length > 0, "the new version's preview");
  equal(fixture.el.querySelectorAll(".tkr-history-preview").length, 1, "only the new version is shown");
});

test("a preview error that arrives after another version was chosen is not shown (#5284)", async (t) => {
  const fixture = await twoVersions(t);
  const store = fixture.workspace.history;
  const preview = store.preview.bind(store);
  const late = hold(store, "preview", () => { throw new Error("Old version unreadable"); });
  await clickRow(fixture.el, "before a delete");
  store.preview = preview;
  await clickRow(fixture.el, "before a run");
  await late.release();
  ok(!statusOf(fixture).includes("Old version unreadable"));
});

test("a restore that finishes after another version was chosen names the file that failed and shows no report (#5284)", async (t) => {
  const fixture = await twoVersions(t);
  const late = hold(fixture.workspace, "restoreHistoryEntry",
    () => ({ groupId: "g", restoreGroupId: null, files: [{ path: PATH, result: "failed", message: "Disk full." }] }));
  await click(fixture.el, "Restore this version", () => buttonWithOrNull(fixture.el, "Confirm restore") !== null);
  await act(() => { buttonWith(fixture.el, "Confirm restore").click(); });
  await clickRow(fixture.el, "before a delete");
  await late.release();
  ok(fixture.el.querySelector("[aria-label='Restore report']") === null, "its Undo and Retry are not offered beside another version");
  equal(statusOf(fixture), `Nothing was restored. ${PATH}: Disk full.`);
});

test("a restore or delete that fails after another version was chosen says which file it was (#5315)", async (t) => {
  const fixture = await twoVersions(t);
  const uncertain = hold(fixture.workspace, "restoreHistoryEntry",
    () => ({ groupId: "g", restoreGroupId: null, files: [{ path: PATH, result: "kept-uncertain", message: "The file has changed." }, { path: OTHER, result: "restored", message: "Fine." }, { path: "Main/x.gam", result: "uncovered" }] }));
  const restore = async (): Promise<void> => {
    await click(fixture.el, "Restore this version", () => buttonWithOrNull(fixture.el, "Confirm restore") !== null);
    await act(() => { buttonWith(fixture.el, "Confirm restore").click(); });
  };
  await restore();
  await clickRow(fixture.el, "before a delete");
  await uncertain.release();
  equal(statusOf(fixture), `Nothing was restored. ${PATH}: The file has changed. Main/x.gam: uncovered.`);

  await clickRow(fixture.el, "before a run");
  equal(statusOf(fixture), "", "choosing a version clears the last result in Project");
  const thrown = hold(fixture.workspace, "restoreHistoryEntry", () => { throw new Error("Disk full."); });
  await restore();
  await clickRow(fixture.el, "before a delete");
  await thrown.release();
  equal(statusOf(fixture), `${PATH}: Disk full.`);

  await clickRow(fixture.el, "before a run");
  const deleted = hold(fixture.workspace.history, "deleteEntry", () => { throw new Error("Not allowed."); });
  await click(fixture.el, "Delete from history", () => buttonWithOrNull(fixture.el, "Confirm delete") !== null);
  await act(() => { buttonWith(fixture.el, "Confirm delete").click(); });
  await clickRow(fixture.el, "before a delete");
  await deleted.release();
  equal(statusOf(fixture), `${PATH}: Not allowed.`);
});

test("an error from one checkpoint goes when another is chosen, and late file previews are ignored (#5315)", async (t) => {
  const fixture = await twoVersions(t);
  await fixture.workspace.createNamedCheckpoint("Before the cave");
  await fixture.workspace.createNamedCheckpoint("After the cave");
  await click(fixture.el, "Checkpoints", () => buttonWithOrNull(fixture.el, "After the cave") !== null);
  const checkpoints = fixture.workspace.checkpoints;
  const preview = checkpoints.preview.bind(checkpoints);
  const broken = hold(checkpoints, "preview", () => ({ ok: false, error: { message: "Copy unreadable" } }));
  await clickRow(fixture.el, "Before the cave");
  await broken.release();
  equal(statusOf(fixture), "Copy unreadable");
  checkpoints.preview = preview;
  await clickRow(fixture.el, "After the cave");
  await settleUntil(() => fixture.el.querySelector(".tkr-history-preview") !== null, "the checkpoint's file");
  equal(statusOf(fixture), "");

  for (const answer of [() => { throw new Error("Copy unreadable"); }, () => ({ ok: true, value: { bytes: exampleMain(9) } })]) {
    const late = hold(checkpoints, "preview", answer);
    await clickRow(fixture.el, "Before the cave");
    checkpoints.preview = preview;
    await click(fixture.el, "Project", () => fixture.el.querySelector(".tkr-history-preview") === null);
    await late.release();
    equal(statusOf(fixture), "");
    ok(fixture.el.querySelector(".tkr-history-preview") === null, "nothing is shown for a checkpoint no longer chosen");
    await click(fixture.el, "Checkpoints", () => buttonWithOrNull(fixture.el, "Before the cave") !== null);
  }
});

test("a late error names the checkpoint it is about, and an error goes with its list (#5362)", async (t) => {
  const fixture = await twoVersions(t);
  await fixture.workspace.createNamedCheckpoint("Cave");
  await fixture.workspace.createNamedCheckpoint("Later");
  await click(fixture.el, "Checkpoints", () => buttonWithOrNull(fixture.el, "Later") !== null);
  const checkpoints = fixture.workspace.checkpoints;
  const list = checkpoints.list.bind(checkpoints);
  const fail = async (row: string, message: string): Promise<void> => {
    await clickRow(fixture.el, row);
    const late = hold(checkpoints, "deleteGroup", () => ({ ok: false, error: { message } }));
    await click(fixture.el, "Delete from history", () => buttonWithOrNull(fixture.el, "Confirm delete") !== null);
    await act(() => { buttonWith(fixture.el, "Confirm delete").click(); });
    await clickRow(fixture.el, "Later");
    await late.release();
  };
  await fail("Cave", "Boards/Cave.brd is locked.");
  equal(statusOf(fixture), "Checkpoint Cave: Boards/Cave.brd is locked.", "a file with the same name does not hide the checkpoint's");

  // A group without a name is told apart by the time its row shows.
  let time = "";
  let restores: string | null = null;
  checkpoints.list = async () => {
    const listed = await list();
    return listed.ok ? { ...listed, value: listed.value.map((group) => "files" in group && group.name === "Cave" ? { ...group, name: null, time, restores } : group) } : listed;
  };
  for (const [origin, word, at] of [[null, "Checkpoint", "2026-01-02T03:04:05Z"], ["earlier", "Restore", "2026-02-03T04:05:06Z"]] as const) {
    restores = origin;
    time = at;
    const shown = new Date(at).toLocaleString();
    await click(fixture.el, "Project", () => buttonWithOrNull(fixture.el, "before a run") !== null);
    await click(fixture.el, "Checkpoints", () => buttonWithOrNull(fixture.el, "Later") !== null);
    await settleUntil(() => buttonWithOrNull(fixture.el, shown) !== null, "the unnamed row");
    await fail(shown, "Disk full.");
    equal(statusOf(fixture), `${word} ${shown}: Disk full.`);
  }

  await click(fixture.el, "Project", () => buttonWithOrNull(fixture.el, "before a run") !== null);
  equal(statusOf(fixture), "", "the problem belonged to Checkpoints");
});

test("a late comparison with a saved version, or its error, is ignored, and a new comparison clears the error (#5315)", async (t) => {
  const fixture = await twoVersions(t);
  await fixture.workspace.history.keep(PATH, exampleMain(8), "before-restore");
  const select = (): HTMLSelectElement => fixture.el.querySelector<HTMLSelectElement>("select[aria-label='Compare with']")!;
  await settleUntil(() => (select()?.options.length ?? 0) > 2, "the other saved version");
  const saved = select().options[2]!.value;
  const choose = async (value: string): Promise<void> => { await act(() => { select().value = value; select().dispatchEvent(new Event("change", { bubbles: true })); }); };
  const store = fixture.workspace.history;
  const preview = store.preview.bind(store);
  const previews = (): number => fixture.el.querySelectorAll(".tkr-history-preview").length;
  for (const answer of [undefined, () => { throw new Error("Old version unreadable"); }]) {
    const late = hold(store, "preview", answer);
    await choose(saved);
    store.preview = preview;
    await choose("none");
    await late.release();
    equal(previews(), 1);
    equal(statusOf(fixture), "");
  }
  const broken = hold(store, "preview", () => { throw new Error("Old version unreadable"); });
  await choose(saved);
  await broken.release();
  equal(statusOf(fixture), "Old version unreadable");
  store.preview = preview;
  await choose(saved);
  await settleUntil(() => previews() === 2, "the comparison");
  equal(statusOf(fixture), "");
});

test("a curator review that opens after another version was chosen leaves that version's report alone (#5284)", async (t) => {
  const fixture = await setUp();
  t.after(() => { fixture.el.remove(); fixture.workspace.dispose(); });
  await fixture.workspace.history.keep(PATH, exampleMain(9), "before-run");
  await fixture.workspace.history.keep(OTHER, exampleMain(9), "before-delete");
  let opened = (): void => {};
  const opening = new Promise<null>((resolve) => { opened = () => resolve(null); });
  let asked = false;
  const answers = [
    { groupId: "g", restoreGroupId: null, files: [{ path: PATH, result: "curation-review-required", message: "Review first.", curationGroups: [{ id: "c", owner: { mainPath: PATH, projectFolder: "" } }] }] },
    { groupId: "h", restoreGroupId: null, files: [{ path: OTHER, result: "failed", message: "Disk full." }] },
  ];
  (fixture.workspace as unknown as { restoreHistoryEntry: () => Promise<unknown> }).restoreHistoryEntry = async () => answers.shift();
  void act(() => {
    mountHistory(fixture.el, { workspace: fixture.workspace, files: fixture.host.fs, activePath: PATH, openCurationReview: () => { asked = true; return opening; } });
  });
  await click(fixture.el, "Project", () => buttonWithOrNull(fixture.el, "before a delete") !== null);
  const restoreRow = async (row: string, finished: () => boolean): Promise<void> => {
    await clickRow(fixture.el, row);
    await click(fixture.el, "Restore this version", () => buttonWithOrNull(fixture.el, "Confirm restore") !== null);
    await click(fixture.el, "Confirm restore", finished);
  };
  const report = (): string => fixture.el.querySelector("[aria-label='Restore report']")?.textContent ?? "";
  await restoreRow("before a run", () => asked);
  await restoreRow("before a delete", () => report().includes("Disk full."));
  await act(async () => { opened(); await yieldTurn(); await yieldTurn(); });
  match(report(), /Disk full\./, "the report on screen belongs to the version chosen now");
  equal(statusOf(fixture), "Nothing was restored.");
});

test("choosing a checkpoint keeps the message that led to it (#5284)", async (t) => {
  const fixture = await twoVersions(t);
  await click(fixture.el, "Create project checkpoint", () => buttonWithOrNull(fixture.el, "named checkpoint") !== null);
  const said = statusOf(fixture);
  match(said, /saved: /);
  await clickRow(fixture.el, "named checkpoint");
  await settle();
  equal(statusOf(fixture), said);
});

test("a document switch in Project or Checkpoints keeps the selection and drops only the confirmation (#5284)", async (t) => {
  const fixture = await twoVersions(t);
  await fixture.workspace.createNamedCheckpoint("Before the cave");
  for (const [timeline, row, path] of [["Project", "before a run", OTHER], ["Checkpoints", "Before the cave", PATH]] as const) {
    await click(fixture.el, timeline, () => buttonWithOrNull(fixture.el, row) !== null);
    await clickRow(fixture.el, row);
    await click(fixture.el, "Delete from history", () => buttonWithOrNull(fixture.el, "Confirm delete") !== null);
    show({ ...fixture, activePath: path });
    await settle();
    ok(buttonWithOrNull(fixture.el, "Confirm delete") === null, `${timeline}: the confirmation is dropped`);
    equal(buttonWith(fixture.el, row).getAttribute("aria-pressed"), "true", `${timeline}: the selection stays`);
  }
});

test("Cancel returns focus to the action that asked, and restore sits above the preview (#5271)", async (t) => {
  const fixture = await setUp();
  t.after(() => { fixture.el.remove(); fixture.workspace.dispose(); });
  await fixture.workspace.history.keep(PATH, exampleMain(9), "before-run");
  show(fixture);
  await settleUntil(() => buttonWithOrNull(fixture.el, "before a run") !== null, "the entry");
  await clickRow(fixture.el, "before a run");
  await settleUntil(() => fixture.el.querySelector(".tkr-history-preview") !== null, "the preview");
  const actions = fixture.el.querySelector(".tkr-history-actions")!;
  ok((actions.compareDocumentPosition(fixture.el.querySelector(".tkr-history-preview")!) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0);
  for (const [ask, confirm] of [["Restore this version", "Confirm restore"], ["Delete from history", "Confirm delete"]] as const) {
    await click(fixture.el, ask, () => buttonWithOrNull(fixture.el, confirm) !== null);
    await act(() => { buttonWith(fixture.el, "Cancel").focus(); });
    await click(fixture.el, "Cancel", () => buttonWithOrNull(fixture.el, "Cancel") === null);
    ok(buttonWith(fixture.el, ask).isSameNode(document.activeElement), `focus is back on "${ask}"`);
  }
});

test("a chosen checkpoint says how many files its restore replaces (#5271)", async (t) => {
  const fixture = await setUp();
  t.after(() => { fixture.el.remove(); fixture.workspace.dispose(); });
  ok((await fixture.host.fs.write(OTHER, exampleMain(9))).ok);
  await fixture.workspace.createNamedCheckpoint("Before the cave");
  show(fixture);
  await click(fixture.el, "Checkpoints", () => buttonWithOrNull(fixture.el, "Before the cave") !== null);
  await clickRow(fixture.el, "Before the cave");
  equal(fixture.el.querySelector("[data-history-consequence]")?.textContent, "Whole checkpoint: restores 2 files");
});

test("a checkpoint that created a file says its restore removes it (#5271)", async (t) => {
  const fixture = await setUp();
  t.after(() => { fixture.el.remove(); fixture.workspace.dispose(); });
  // Restoring a version of a file that is not on disk creates it, so undoing that group removes the file.
  await fixture.workspace.history.keep(OTHER, exampleMain(9), "before-delete");
  const [entry] = await fixture.workspace.history.documentTimeline(OTHER);
  const restored = await fixture.workspace.restoreHistoryEntry(entry!.id);
  ok(restored.restoreGroupId !== null);
  show(fixture);
  await click(fixture.el, "Checkpoints", () => buttonWithOrNull(fixture.el, "1 files") !== null);
  await clickRow(fixture.el, "1 files");
  equal(fixture.el.querySelector("[data-history-consequence]")?.textContent, "Whole checkpoint: removes 1 file");
});

test("a restore's own checkpoint does not count a file it left alone (#5271)", async (t) => {
  const fixture = await setUp();
  t.after(() => { fixture.el.remove(); fixture.workspace.dispose(); });
  const [one, two] = ["Prg/one.prg", "Prg/two.prg"] as const;
  const write = async (path: string, text: string): Promise<void> => { ok((await fixture.host.fs.write(path, new TextEncoder().encode(text))).ok); };
  for (const path of [one, two]) await write(path, "first");
  const named = await fixture.workspace.createNamedCheckpoint("Before the cave");
  for (const path of [one, two]) await write(path, "second");
  const first = await fixture.workspace.restoreHistoryGroup(named.id);
  ok(first.restoreGroupId !== null);
  await write(two, "third");
  const undo = await fixture.workspace.restoreHistoryGroup(first.restoreGroupId);
  deepEqual(undo.files.filter((file) => file.path.startsWith("Prg/")).map((file) => `${file.path} ${file.result}`), [`${one} restored`, `${two} kept-changed`], "one file had changed since, so it was kept");
  show(fixture);
  await click(fixture.el, "Checkpoints", () => buttonWithOrNull(fixture.el, "Before the cave") !== null);
  const said: (string | null | undefined)[] = [];
  for (const row of fixture.el.querySelectorAll<HTMLButtonElement>("ol[aria-label='History entries'] button")) {
    await act(() => { row.click(); });
    said.push(fixture.el.querySelector("[data-history-consequence]")?.textContent);
  }
  deepEqual(said.sort(), ["Whole checkpoint: restores 1 file", "Whole checkpoint: restores 2 files", "Whole checkpoint: restores 3 files"],
    "the undo wrote one file, the first restore two, and the named checkpoint holds all three");
});

test("a file a restore kept is not described as missing (#5284)", async (t) => {
  const fixture = await setUp();
  t.after(() => { fixture.el.remove(); fixture.workspace.dispose(); });
  const path = "Prg/one.prg";
  const write = async (text: string): Promise<void> => { ok((await fixture.host.fs.write(path, new TextEncoder().encode(text))).ok); };
  await write("first");
  const named = await fixture.workspace.createNamedCheckpoint("Before the cave");
  await write("second");
  const first = await fixture.workspace.restoreHistoryGroup(named.id);
  await write("third");
  await fixture.workspace.restoreHistoryGroup(first.restoreGroupId!);
  const listed = await fixture.workspace.checkpoints.list();
  ok(listed.ok);
  const kept = listed.value.find((group) => "files" in group && group.files.some((file) => file.path === path && file.status === "kept-changed"));
  ok(kept !== undefined && "files" in kept && kept.files.find((file) => file.path === path)!.before === null, "the group records no earlier bytes for the kept file");
  show(fixture);
  await click(fixture.el, "Checkpoints", () => buttonWithOrNull(fixture.el, "Before the cave") !== null);
  let seen = false;
  for (const row of fixture.el.querySelectorAll<HTMLButtonElement>("ol[aria-label='History entries'] button")) {
    await act(() => { row.click(); });
    const item = [...fixture.el.querySelectorAll("[aria-label='Checkpoint contents'] li")].find((candidate) => candidate.textContent?.startsWith(path) === true && candidate.textContent.includes("kept changed"));
    if (item === undefined) continue;
    seen = true;
    equal(item.textContent, `${path} · kept changed`);
  }
  ok(seen, "the kept file is listed");
});

test("creating a checkpoint does not carry the chosen document version into Checkpoints (#5271)", async (t) => {
  const fixture = await setUp();
  t.after(() => { fixture.el.remove(); fixture.workspace.dispose(); });
  await fixture.workspace.history.keep(PATH, exampleMain(9), "before-run");
  show(fixture);
  await settleUntil(() => buttonWithOrNull(fixture.el, "before a run") !== null, "the entry");
  await clickRow(fixture.el, "before a run");
  await click(fixture.el, "Restore this version", () => buttonWithOrNull(fixture.el, "Confirm restore") !== null);
  await click(fixture.el, "Create project checkpoint", () => buttonWith(fixture.el, "Checkpoints").getAttribute("aria-pressed") === "true");
  ok(fixture.el.querySelector(".tkr-history-actions") === null, "no restore or delete is offered for the old version");
});

test("an empty timeline is reported only after loading succeeds", async () => {
  const fixture = await setUp();
  let rejectLoad!: (error: Error) => void;
  const loading = new Promise<never>((_, reject) => { rejectLoad = reject; });
  const failedHistory = {
    ...fixture.workspace.history,
    location: { kind: "session-memory" as const, description: "History lasts for this session." },
    reload: () => loading,
  };
  show({ ...fixture, workspace: { ...fixture.workspace, history: failedHistory } });
  const notice = () => [...fixture.el.querySelectorAll('[role="status"]')].find((item) => item.textContent === "Session-only history");
  await settleUntil(() => notice() !== undefined, "the session-only notice");
  equal(notice()?.closest("details"), null);
  equal(fixture.el.textContent?.includes("No versions yet"), false);
  rejectLoad(new Error("History read failed"));
  await settleUntil(() => fixture.el.textContent?.includes("History read failed") === true, "the history read error");
  equal(fixture.el.textContent?.includes("No versions yet"), false);

  const empty = await setUp();
  show(empty);
  await settleUntil(() => empty.el.textContent?.includes("No versions yet") === true, "the settled empty timeline");
});

test("crossing the warning offers thinning, and nothing is removed unless the creator confirms", async () => {
  const fixture = await setUp({ warnBytes: 1, autoFloorMs: 0 });
  ok(fixture.document.apply({ type: "set-game-title", title: "One" }).ok);
  ok((await fixture.document.save("auto")).ok);
  ok(fixture.document.apply({ type: "set-game-title", title: "Two" }).ok);
  ok((await fixture.document.save("auto")).ok);
  show(fixture);
  await settleUntil(() => buttonWithOrNull(fixture.el, "Show what could be thinned") !== null, "the thinning offer");
  const storage = fixture.el.querySelector("[data-history-location]")?.closest("details");
  ok(storage !== null && storage !== undefined && !storage.open);
  const warning = fixture.el.querySelector(".tkr-history-warning[role=alert]");
  ok(warning !== null && warning.closest("details") === null);
  match(warning.textContent ?? "", /Nothing has been removed/);
  const before = (await fixture.workspace.history.documentTimeline(PATH)).length;
  await click(fixture.el, "Show what could be thinned", () => /Remove these|old enough/.test(fixture.el.textContent ?? ""));
  ok((await fixture.workspace.history.documentTimeline(PATH)).length === before, "offering removed nothing");
  if (buttonWithOrNull(fixture.el, "Keep everything") !== null) {
    await click(fixture.el, "Keep everything", () => buttonWithOrNull(fixture.el, "Keep everything") === null);
    equal((await fixture.workspace.history.documentTimeline(PATH)).length, before, "declining the offer removed nothing");
  }
});

test("a binary kind whose bytes happen to be valid UTF-8 still gets no line comparison (#2843)", async () => {
  const fixture = await setUp();
  // A tileset is a binary kind; these bytes decode as UTF-8 (ASCII), so only the registry gate can suppress a line diff.
  const bytes = new TextEncoder().encode("AAAA\nBBBB");
  ok((await fixture.host.fs.write("Tiles/ascii.tst", bytes)).ok);
  await fixture.workspace.history.recordSave("Tiles/ascii.tst", bytes, "manual");
  show({ ...fixture, activePath: "Tiles/ascii.tst" });
  await settleUntil(() => fixture.el.querySelectorAll("ol[aria-label='History entries'] button").length === 1, "the tileset's entry");
  await clickRow(fixture.el, "saved");
  await settleUntil(() => fixture.el.querySelector("select[aria-label='Compare with']") !== null, "the comparison choices");
  const select = fixture.el.querySelector<HTMLSelectElement>("select[aria-label='Compare with']")!;
  await act(() => { select.value = "current"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await settleUntil(() => fixture.el.querySelectorAll(".tkr-history-preview").length === 2, "the second pane");
  equal(fixture.el.querySelector("[aria-label='Line comparison']"), null, "a binary kind is never compared line by line, even when its bytes are text-like");
});

test("native clip history compares saved UTF-8 versions line by line", async () => {
  const fixture = await setUp();
  const path = "Misc/walk.tkranm";
  const before = "contract: animation-clip\nversion: 1.0.0-pre.1\ncanvas: {width: 32, height: 32}\ndelay: 0.15 # timing\nframes:\n  - image: bitmap/walk.png\n";
  const after = before.replace("delay: 0.15", "delay: 0.25");
  ok((await fixture.host.fs.write(path, new TextEncoder().encode(after))).ok);
  await fixture.workspace.history.recordSave(path, new TextEncoder().encode(before), "manual");
  show({ ...fixture, activePath: path });
  await settleUntil(() => fixture.el.querySelectorAll("ol[aria-label='History entries'] button").length === 1, "the clip history entry");
  await clickRow(fixture.el, "saved");
  await settleUntil(() => fixture.el.querySelector("select[aria-label='Compare with']") !== null, "the clip comparison choices");
  const select = fixture.el.querySelector<HTMLSelectElement>("select[aria-label='Compare with']")!;
  await act(() => { select.value = "current"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await settleUntil(() => fixture.el.querySelector("[aria-label='Line comparison']") !== null, "the clip line comparison");
  const comparison = fixture.el.querySelector("[aria-label='Line comparison']")!;
  match(comparison.textContent ?? "", /delay: 0\.15/);
  match(comparison.textContent ?? "", /delay: 0\.25/);
});

test("SCM refresh hides stale diff and disables commit until the new preview is loaded", async () => {
  const fixture = await setUp();
  let unstaged = true;
  let stagedBytes = "A";
  let stageStarted = false;
  let stageCalls = 0;
  let logCalls = 0;
  let diffCalls = 0;
  let commitCalls = 0;
  let pauseStatuses = 0;
  let staleStatusReturned = false;
  let currentRefreshDiffStarted = false;
  let currentRefreshDiffReturned = false;
  let releaseStageGate!: () => void;
  let releaseCurrentDiff!: () => void;
  let stageReleased = false;
  const statusReleases: Array<() => void> = [];
  const stageGate = new Promise<void>((resolve) => { releaseStageGate = resolve; });
  const currentDiffGate = new Promise<void>((resolve) => { releaseCurrentDiff = resolve; });
  const releaseStage = (): void => {
    if (stageReleased) return;
    stageReleased = true;
    releaseStageGate();
  };
  const scm: ScmService = {
    status: async () => {
      if (pauseStatuses > 0) {
        const callIndex = 2 - pauseStatuses;
        pauseStatuses -= 1;
        await new Promise<void>((resolve) => { statusReleases[callIndex] = resolve; });
        if (callIndex === 0) staleStatusReturned = true;
      }
      return platformOk([{ path: "notes.txt", staged: true, unstaged }]);
    },
    diff: async (path) => {
      const call = ++diffCalls;
      const before = new TextEncoder().encode("old");
      const after = new TextEncoder().encode(stagedBytes);
      const working = new TextEncoder().encode(unstaged ? "B" : stagedBytes);
      if (call === 2) {
        currentRefreshDiffStarted = true;
        await currentDiffGate;
        currentRefreshDiffReturned = true;
      }
      return platformOk({
        path,
        staged: { before, after, binary: false, mode: null },
        unstaged: unstaged ? { before: after, after: working, binary: false, mode: null } : null,
        before,
        after: working,
        binary: false,
      });
    },
    stage: async () => {
      stageCalls += 1;
      stageStarted = true;
      await stageGate;
      stagedBytes = "B";
      unstaged = false;
      return platformOk(undefined);
    },
    commit: async (message) => {
      commitCalls += 1;
      return platformOk({ oid: "a".repeat(40), message, author: { name: "Toolkit", email: "toolkit@example.invalid" }, timestamp: 1 });
    },
    log: async () => { logCalls += 1; return platformOk([]); },
  };
  show(fixture, scm);
  await act(() => { buttonWith(fixture.el, "Source Control").click(); });
  await settleUntil(() => fixture.el.querySelector("section[aria-label='Source control']") !== null, "source control panel", 500);
  await settleUntil(() => buttonWithOrNull(fixture.el, "notes.txt") !== null, "initial source control load", 500);
  await settleUntil(() => buttonWith(fixture.el, "Stage").disabled === false, "the initial refresh to finish", 500);
  await act(() => { buttonWith(fixture.el, "notes.txt").click(); });
  await settleUntil(() => fixture.el.querySelector("[aria-label='Unstaged text diff for notes.txt']")?.textContent?.includes("A") === true, "the initial A preview", 500);
  const message = fixture.el.querySelector<HTMLInputElement>("input[required]")!;
  await act(() => { message.value = "race proof"; message.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(() => { buttonWith(fixture.el, "Stage").click(); });
  try {
    await settleUntil(() => stageStarted, "stage is waiting for the index write", 500);
    equal(fixture.el.querySelector("[aria-label='Diff preview for notes.txt']"), null, "stage invalidates the old preview before the index write finishes");
    equal(buttonWith(fixture.el, "Commit staged changes").disabled, true, "commit is disabled while stage is pending");

    pauseStatuses = 2;
    await act(() => { buttonWith(fixture.el, "Refresh source control").click(); });
    await act(async () => { await fixture.document.save("manual"); });
    await settleUntil(() => statusReleases.length === 2, "the overlapping refresh and save SCM reads", 500);
    equal(fixture.el.querySelector("[aria-label='Diff preview for notes.txt']"), null, "concurrent refresh cannot restore the stale preview");
    equal(buttonWith(fixture.el, "Commit staged changes").disabled, true, "refresh and save cannot clear the stage lock");

    statusReleases[1]!();
    await settleUntil(() => currentRefreshDiffStarted, "the newer refresh's diff", 500);
    releaseCurrentDiff();
    await settleUntil(() => currentRefreshDiffReturned, "the newer refresh's diff completion", 500);
    equal(logCalls, 2, "only the current overlapping refresh reads the log");
    await act(async () => { await yieldTurn(); });
    equal(fixture.el.querySelector("[aria-label='Diff preview for notes.txt']"), null, "a completed refresh cannot restore a stale preview during stage");
    equal(buttonWith(fixture.el, "Commit staged changes").disabled, true, "a completed refresh cannot enable commit during stage");
    statusReleases[0]!();
    await settleUntil(() => staleStatusReturned, "the superseded refresh's status response", 500);
    await act(async () => { await yieldTurn(); });
    equal(buttonWith(fixture.el, "Commit staged changes").disabled, true, "the superseded refresh cannot enable commit during stage");

    releaseStage();
    await settleUntil(() => fixture.el.querySelector("[aria-label='Staged text diff for notes.txt']")?.textContent?.includes("B") === true, "the replacement staged preview", 500);
    equal(stageCalls, 1, "one stage request completed");
    equal(buttonWith(fixture.el, "Commit staged changes").disabled, false, "commit becomes available only with the replacement preview");
    await act(() => { buttonWith(fixture.el, "Commit staged changes").click(); });
    await settleUntil(() => commitCalls === 1, "the commit", 500);
  } finally {
    releaseStage();
    for (const release of statusReleases) release();
    releaseCurrentDiff();
  }
});

test("a remounted source-control panel waits for an in-flight stage before reading Git state", async (t) => {
  const fixture = await setUp();
  t.after(() => { fixture.workspace.dispose(); fixture.el.remove(); });

  const stagedBytes = new TextEncoder().encode("staged B");
  let stagePending = false;
  let staged = false;
  let commitCount = 0;
  let finishStage!: () => void;
  let stageEnteredResolve!: () => void;
  let releaseStage!: () => void;
  let stageDone = Promise.resolve();
  const stageGate = new Promise<void>((resolve) => { releaseStage = resolve; });
  const stageEntered = new Promise<void>((resolve) => { stageEnteredResolve = resolve; });
  const scm: ScmService = {
    async status() {
      if (stagePending) await stageDone;
      return platformOk([{ path: PATH, staged, unstaged: !staged }]);
    },
    async diff(path) {
      if (stagePending) await stageDone;
      const change = { before: null, after: stagedBytes, binary: false, mode: null };
      return platformOk({
        path,
        staged: staged ? change : null,
        unstaged: staged ? null : change,
        before: null,
        after: stagedBytes,
        binary: false,
      });
    },
    async stage() {
      stagePending = true;
      stageDone = new Promise<void>((resolve) => { finishStage = resolve; });
      stageEnteredResolve();
      await stageGate;
      staged = true;
      stagePending = false;
      finishStage();
      return platformOk(undefined);
    },
    async commit(message) {
      commitCount += 1;
      return platformOk({ oid: "commit", message, author: { name: "Toolkit", email: "toolkit@example.invalid" }, timestamp: 0 });
    },
    async log() {
      if (stagePending) await stageDone;
      return platformOk([]);
    },
  };
  show(fixture, scm);
  await click(fixture.el, "Source Control", () => fixture.el.querySelector("section[aria-label='Source control']") !== null);
  await settleUntil(() => buttonWithOrNull(fixture.el, PATH) !== null, "the tracked file");
  await settleUntil(() => buttonWithOrNull(fixture.el, "Stage")?.disabled === false, "the file's Stage action");
  await act(() => { buttonWith(fixture.el, "Stage").click(); });
  try {
    await stageEntered;
    const oldPanel = fixture.el.querySelector("section[aria-label='Source control']")!;
    await click(fixture.el, "Checkpoints", () => oldPanel.isConnected === false);
    await click(fixture.el, "Source Control", () => {
      const current = fixture.el.querySelector("section[aria-label='Source control']");
      return current !== null && current !== oldPanel;
    });
    await settleUntil(() => buttonWithOrNull(fixture.el, "Commit staged changes") !== null, "the remounted commit control");
    const message = fixture.el.querySelector<HTMLInputElement>("input[required]")!;
    await act(() => { message.value = "after stage"; message.dispatchEvent(new Event("input", { bubbles: true })); });
    equal(buttonWith(fixture.el, "Commit staged changes").disabled, true, "the remounted panel cannot enable Commit from the pre-stage index");
    equal(commitCount, 0, "clicking the disabled control does not queue a commit");
    await act(() => { buttonWith(fixture.el, "Commit staged changes").click(); });
    equal(commitCount, 0, "a commit cannot begin while Stage is pending");

    releaseStage();
    await settleUntil(() => buttonWithOrNull(fixture.el, PATH) !== null, "the post-stage status");
    await act(() => { buttonWith(fixture.el, PATH).click(); });
    await settleUntil(
      () => fixture.el.querySelector("[aria-label='Staged text diff for Main/example.gam']")?.textContent?.includes("staged B") === true,
      "the replacement staged preview",
    );
    equal(buttonWith(fixture.el, "Commit staged changes").disabled, false, "the fresh staged index enables Commit");
    await act(() => { buttonWith(fixture.el, "Commit staged changes").click(); });
    await settleUntil(() => commitCount === 1, "the single explicit commit");
  } finally {
    releaseStage();
  }
});

test("the ignore offer asks before writing .gitignore and records nothing when declined", async () => {
  const fixture = await setUp();
  await fixture.host.fs.createFolder(".git");
  await fixture.host.fs.write(".git/HEAD", new TextEncoder().encode("ref: refs/heads/main"));
  show(fixture);
  await settleUntil(() => fixture.el.querySelector("[aria-label='Git ignore offer']") !== null, "the ignore offer");
  match(fixture.el.textContent ?? "", /Nothing is written unless you accept/);
  equal(fixture.host.bytesOf(".gitignore"), undefined, "the offer wrote nothing");
  await click(fixture.el, "Add the line", () => fixture.host.bytesOf(".gitignore") !== undefined);
  match(new TextDecoder().decode(fixture.host.bytesOf(".gitignore")!), /\.tkr-history\//);
});

test("a history problem is shown to the creator instead of being hidden", async () => {
  const fixture = await setUp();
  fixture.workspace.history.reportProblem(PATH, "Main/example.gam was saved, but its history could not be recorded: disk full");
  show(fixture);
  await settleUntil(() => fixture.el.querySelector("[aria-label='History problems']") !== null, "the problem");
  match(fixture.el.querySelector("[aria-label='History problems']")?.textContent ?? "", /disk full/);
});

test("the history panel's actions are declared commands: the palette lists them while it has focus, with reasons, and its keys work", async () => {
  const { createCommandRegistry } = await import("@tk-reawakened/editor-model");
  const { connectEditorCommands } = await import("../dist/editor-commands.js");
  const fixture = await setUp();
  ok(fixture.document.apply({ type: "set-game-title", title: "A save" }).ok);
  ok((await fixture.document.save("manual")).ok);
  show(fixture);
  await settleUntil(() => fixture.el.querySelectorAll("ol[aria-label='History entries'] button").length === 2, "the two entries");
  const registry = createCommandRegistry();
  const stop = connectEditorCommands(fixture.el, registry);
  try {
    const panel = fixture.el.querySelector<HTMLElement>("section.tkr-history")!;
    ok(panel.hasAttribute("data-tkr-command-scope"));
    await act(() => { buttonWith(panel, "Project").focus(); });
    const command = (id: string) => registry.getCommands().find((candidate) => candidate.id === id);
    ok(command("history.showProjectTimeline") !== undefined, "focusing the panel lists its commands");
    equal(command("history.restoreSelected")!.disabledReason, "Choose a history entry or checkpoint first");
    equal(registry.getCommands().filter((candidate) => candidate.label === "Project").length, 0, "a converted button is not adapted a second time");

    await act(() => { registry.execute("history.showProjectTimeline"); });
    await settleUntil(() => buttonWith(panel, "Project").getAttribute("aria-pressed") === "true", "the project timeline from the palette");

    await clickRow(panel, "saved");
    equal(command("history.deleteSelected")!.disabled, undefined, "a selection enables delete");
    const row = panel.querySelector<HTMLButtonElement>("ol[aria-label='History entries'] button[aria-pressed='true']")!;
    await act(() => { row.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true })); });
    await settleUntil(() => buttonWithOrNull(panel, "Confirm delete") !== null, "Delete to arm the delete");
    await act(() => { row.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await settleUntil(() => buttonWithOrNull(panel, "Confirm delete") === null, "Escape to cancel it");
    equal(panel.querySelectorAll("ol[aria-label='History entries'] button").length, 2, "nothing was deleted");
  } finally {
    stop();
    removeHost(fixture);
  }
});

function removeHost(fixture: Fixture): void {
  fixture.el.remove();
}

test("protected history hands off the exact timeline ID and the selected file within a named checkpoint", async (t) => {
  const fixture = await setUp();
  t.after(() => { fixture.workspace.dispose(); fixture.el.remove(); });
  const otherPath = "Tiles/a.tst";
  const path = "Tiles/B.tst";
  const owner = { mainPath: PATH, projectFolder: "" };
  const detail = tilesetDetail(6)!;
  const bytes = writeTileset({ version: 20, detail, residue: Uint8Array.of(9), tiles: [1, 2, 3].map((color) => ({ pixels: new Uint8Array(256).fill(color) })) });
  ok(bytes.ok);
  for (const tilePath of [otherPath, path]) ok((await fixture.host.fs.write(tilePath, bytes.value)).ok);
  await fixture.workspace.history.keep(path, bytes.value, "before-run");
  const [timeline] = await fixture.workspace.history.documentTimeline(path);
  ok(timeline);
  const checkpoint = await fixture.workspace.createNamedCheckpoint("Before rearranging both sets");
  const port = createTilesetCurationSession({
    fs: fixture.host.fs, projectId: "memory-project", workspace: fixture.workspace, owner,
    resolveOwner: async () => ({ mainPath: owner.mainPath, layout: { projectFolder: owner.projectFolder } }), isCurrent: () => true, externalDocuments: () => [],
  });
  for (const tilePath of [otherPath, path]) {
    ok((await port.dispatch({ action: "open", path: tilePath })).ok);
    ok((await port.dispatch({ action: "operate", operation: { kind: "move", position: 2 } })).ok);
    const proposal = await port.dispatch({ action: "review" });
    ok(proposal.ok && proposal.value.review !== null);
    const published = await port.dispatch({ action: "confirm", reviewId: proposal.value.review.id, acknowledgeIndices: true, acknowledgeFootprint: true, acknowledgeNonAtomic: true });
    ok(published.ok && published.value.published);
  }
  const reordered = fixture.host.bytesOf(path);
  const reorderedOther = fixture.host.bytesOf(otherPath);
  const reviewed: Parameters<OpenCurationReview>[] = [];
  const groupsBefore = await fixture.workspace.checkpoints.list();
  const handle = mountHistory(fixture.el, {
    workspace: fixture.workspace,
    files: fixture.host.fs,
    activePath: path,
    openCurationReview: async (reviewOwner, request) => {
      const result = await port.dispatch(request);
      ok(result.ok && result.value.review !== null, result.ok ? "no proposal" : result.error.message);
      deepEqual(result.value.review.files.map((file) => file.path), [path]);
      reviewed.push([reviewOwner, request]);
      return null;
    },
  });
  t.after(() => handle.dispose());
  await settleUntil(() => buttonWithOrNull(fixture.el, "before a run") !== null, "the saved timeline entry");
  await clickRow(fixture.el, "before a run");
  await click(fixture.el, "Restore this version", () => buttonWithOrNull(fixture.el, "Confirm restore") !== null);
  await click(fixture.el, "Confirm restore", () => reviewed.length === 1);
  deepEqual(reviewed[0], [owner, { action: "history-review", source: { kind: "timeline", entryId: timeline.id } }]);

  await click(fixture.el, "Checkpoints", () => buttonWithOrNull(fixture.el, "Before rearranging both sets") !== null);
  await clickRow(fixture.el, "Before rearranging both sets");
  await click(fixture.el, path, () => buttonWith(fixture.el, path).getAttribute("aria-pressed") === "true");
  await click(fixture.el, "Restore this group", () => buttonWithOrNull(fixture.el, "Confirm restore") !== null);
  await click(fixture.el, "Confirm restore", () => reviewed.length === 2);
  deepEqual(reviewed[1], [owner, { action: "history-review", source: { kind: "checkpoint", groupId: checkpoint.id, path } }]);
  deepEqual(fixture.host.bytesOf(path), reordered);
  deepEqual(fixture.host.bytesOf(otherPath), reorderedOther);
  deepEqual(await fixture.workspace.checkpoints.list(), groupsBefore, "handoff cannot create recovery history before consent");
});
