import { deepEqual, equal } from "node:assert/strict";
import { test } from "node:test";
import { createDocumentActions, type ShownWorkbench } from "../src/document-actions.ts";

test("Save All logs each result and keeps a failure visible in the footer when a later save succeeds", async () => {
  const reports: Array<{ message: string; severity: string }> = [];
  const output: Array<{ message: string; severity: string }> = [];
  const shown = {
    project: {
      workspace: {
        async saveAll() {
          return [
            { document: "Main/blocked.gam", result: { ok: false as const, failure: { message: "Main/blocked.gam is read-only." } } },
            { document: "Main/ready.gam", result: { ok: true as const } },
          ];
        },
      },
    },
    workbench: {},
  } as unknown as ShownWorkbench;
  const actions = createDocumentActions({
    current: () => shown,
    report: (message, severity) => reports.push({ message, severity }),
    recordOutput: (message, severity) => output.push({ message, severity }),
    failed: (cause) => { throw cause; },
  });

  actions.saveAll();
  await Promise.resolve();
  deepEqual(output, [
    { message: "Main/blocked.gam is read-only.", severity: "error" },
    { message: "Saved Main/ready.gam.", severity: "info" },
  ]);
  deepEqual(reports, [{ message: "Save All: 1 failed, 1 saved.", severity: "error" }]);
});

type Entry = { readonly message: string; readonly severity: string };

/** One project whose Save As answers `saved`; `leave` puts another project on screen. */
function switching(saved: () => Promise<unknown>) {
  const reports: Entry[] = [];
  const output: Entry[] = [];
  let shownNow = true;
  const active = { kind: "main", identity: { path: "Main/game.gam" } };
  const calls = { closed: 0, opened: 0, onClose: (): void => undefined, result: { closed: true } as unknown, openProblem: null as string | null };
  const view = { document: active, close: async () => { calls.closed += 1; calls.onClose(); return calls.result; } };
  const shown = {
    project: { project: { name: "First" }, workspace: { saveAs: saved, saveAll: saved } },
    workbench: { activeDocument: () => active, activeView: () => view, openDocument: async () => { calls.opened += 1; return calls.openProblem; } },
  } as unknown as ShownWorkbench;
  const actions = createDocumentActions({
    current: () => shownNow ? shown : null,
    report: (message, severity) => reports.push({ message, severity }),
    recordOutput: (message, severity) => output.push({ message, severity }),
    failed: (cause) => reports.push({ message: String(cause), severity: "failed" }),
  });
  return { actions, reports, output, calls, leave: () => { shownNow = false; } };
}
/** What a Close that fails says, before and after another project has taken the window. */
test("a tab that could not close is reported, or logged once another project has opened (#5347)", async () => {
  const STILL = { message: "Main/game.gam is still open: The disk is full.", severity: "warning" };
  for (const leaves of [false, true]) {
    const s = switching(async () => COPY);
    s.calls.result = { closed: false, reason: "failed", failure: { message: "The disk is full." } };
    if (leaves) s.calls.onClose = s.leave;
    s.actions.close();
    await settled();
    deepEqual([s.output, s.reports], leaves ? [[STILL], []] : [[], [STILL]]);
  }
});

test("a copy that is saved but does not open is named as saved (#5347)", async () => {
  const s = switching(async () => COPY);
  s.calls.openProblem = "The workbench is closed.";
  s.actions.saveAs();
  await settled();
  deepEqual(s.reports, [{ message: `${COPIED.message} Not opened: The workbench is closed.`, severity: "error" }]);
});
const settled = async (): Promise<void> => { for (let turn = 0; turn < 10; turn += 1) await Promise.resolve(); };
const COPY = { ok: true, document: { identity: { path: "Main/copy.gam" } } };
const COPIED = { message: "First: Main/copy.gam (saved as a copy of Main/game.gam).", severity: "info" };

test("a Save As that ends after another project opened is recorded in the output log (#5347)", async () => {
  const early = switching(async () => { early.leave(); return COPY; });
  early.actions.saveAs();
  await settled();
  deepEqual([early.output, early.reports], [[COPIED], []]);
  equal(early.calls.closed, 0, "the project that has gone is not touched");

  const later = switching(async () => COPY);
  later.calls.onClose = later.leave;
  later.actions.saveAs();
  await settled();
  deepEqual([later.output, later.reports], [[COPIED], []]);
  equal(later.calls.opened, 0);

  const stays = switching(async () => COPY);
  stays.actions.saveAs();
  await settled();
  deepEqual([stays.output, stays.reports], [[], [COPIED]]);
});

test("a save that fails after another project opened is recorded in the output log (#5347)", async () => {
  const refused = switching(async () => { refused.leave(); return { ok: false, reason: "failed", failure: { message: "The disk is full." } }; });
  refused.actions.saveAs();
  await settled();
  deepEqual([refused.output, refused.reports], [[{ message: "The disk is full.", severity: "error" }], []]);

  const thrown = switching(async () => { thrown.leave(); throw new Error("The disk went away."); });
  thrown.actions.saveAs();
  await settled();
  deepEqual([thrown.output, thrown.reports], [[{ message: "The disk went away.", severity: "error" }], []]);

  const all = switching(async () => { all.leave(); return [{ document: "Main/game.gam", result: { ok: false, failure: { message: "It is read-only." } } }]; });
  all.actions.saveAll();
  await settled();
  deepEqual([all.output, all.reports], [[{ message: "It is read-only.", severity: "error" }], []]);
});

test("Save writes nothing while a field holds text the document cannot store, and says why (#5015)", async () => {
  const reports: Entry[] = [];
  const reasons: unknown[] = [];
  let saves = 0;
  const active = { kind: "board", save: async () => { saves += 1; return { ok: true }; } };
  const settle = async (reason: unknown) => { reasons.push(reason); return { ok: false, message: "a field is wrong" }; };
  const shown = { project: { workspace: { pendingEdits: () => ({ settle }) } }, workbench: { activeDocument: () => active } } as unknown as ShownWorkbench;
  createDocumentActions({
    current: () => shown, report: (message, severity) => reports.push({ message, severity }), recordOutput: () => undefined, failed: (cause) => { throw cause; },
  }).save();
  await settled();
  deepEqual([reasons, saves, reports], [["explicit"], 0, [{ message: "Not saved: a field is wrong", severity: "error" }]]);
});
