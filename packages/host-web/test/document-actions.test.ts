import { deepEqual } from "node:assert/strict";
import { test } from "node:test";
import { createDocumentActions, type ShownWorkbench } from "../src/document-actions.ts";

test("Save All reports each saved file and refusal with its own severity", async () => {
  const reports: Array<{ message: string; severity: string }> = [];
  const shown = {
    project: {
      workspace: {
        async saveAll() {
          return [
            { document: "Main/ready.gam", result: { ok: true as const } },
            { document: "Main/blocked.gam", result: { ok: false as const, failure: { message: "Main/blocked.gam is read-only." } } },
          ];
        },
      },
    },
    workbench: {},
  } as unknown as ShownWorkbench;
  const actions = createDocumentActions({
    current: () => shown,
    report: (message, severity) => reports.push({ message, severity }),
    failed: (cause) => { throw cause; },
  });

  actions.saveAll();
  await Promise.resolve();
  deepEqual(reports, [
    { message: "Saved Main/ready.gam.", severity: "info" },
    { message: "Main/blocked.gam is read-only.", severity: "error" },
  ]);
});
