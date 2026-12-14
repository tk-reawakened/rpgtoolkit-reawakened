import { deepEqual } from "node:assert/strict";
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
