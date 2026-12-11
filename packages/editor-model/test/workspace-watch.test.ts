// A watching host's folder events reach the documents inside the folder (story 15.3).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import type { FileChange, FileSystemService } from "@tk-reawakened/platform-services";

import { createDocumentWorkspace } from "../src/workspace.ts";

const gam = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/game/Main/example.gam", import.meta.url)));

for (const [label, changed] of [["its folder", "Main"], ["no named path", ""]] as const) {
  test(`a change reported for ${label} checks the open document`, { timeout: 5000 }, async () => {
    const host = createMemoryPlatformServices({ files: { "Main/example.gam": gam }, capabilities: ["folderWrite", "fileWatch"] });
    const project = await host.project.open();
    assert.ok(project.ok);
    let notify!: (change: FileChange) => void;
    const fs: FileSystemService = { ...host.fs, watch: async (_path, onChange) => { notify = onChange; return { ok: true, value: { dispose: () => {} } }; } };
    const workspace = createDocumentWorkspace({ projectId: project.value.id, services: { fs, dialogs: host.dialogs, capabilities: host.capabilities } });
    const opened = await workspace.open("Main/example.gam");
    assert.ok(opened.ok);
    assert.equal(opened.document.apply({ type: "set-game-title", title: "Unsaved" }).ok, true);
    // The file is gone: the document under the reported folder must hear of it and keep its unsaved work.
    await host.fs.delete("Main/example.gam");
    assert.equal(opened.document.getSnapshot().conflict, null);
    // Ends on the document's own publication; nothing here asks it to check.
    const noticed = new Promise<void>((done) => {
      const stop = opened.document.subscribe(() => {
        if (opened.document.getSnapshot().conflict === null) return;
        stop();
        done();
      });
    });
    notify({ kind: "deleted", path: changed });
    await noticed;
    assert.equal(opened.document.getSnapshot().conflict?.kind, "deleted");
    assert.equal((opened.document.getSnapshot() as { readonly gameTitle?: string }).gameTitle, "Unsaved");
    assert.equal(opened.document.getSnapshot().dirty, true);
    workspace.dispose();
  });
}
