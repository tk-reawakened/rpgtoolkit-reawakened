import { readFileSync } from "node:fs";
// The helper the host proofs call: proven here against the memory host, so the native proof only has to drive its host.
import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { createDocumentWorkspace, createNewProject, createProjectWizardHistory, type CheckpointGroup } from "@tk-reawakened/editor-model";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { proveRestoreLifecycle, proveWizardGroup, replayWizardProgress } from "../history-proof.ts";

test("the wizard-group proof reads a produced project's group and checks every planned and written path", async () => {
  const host = createMemoryPlatformServices();
  const created = await createNewProject(host.fs, { gameName: "Proof Quest", mainFile: "Proof.gam", starters: ["start-program", "start-board"] }, undefined, createProjectWizardHistory(host.fs, "memory-project"));
  ok(created.ok);
  const good = await proveWizardGroup(host.fs, created.written, "New project");
  deepEqual(good, { ok: true, problems: [] });
  const wrong = await proveWizardGroup(host.fs, [...created.written, "Main/never.gam"], "New project");
  equal(wrong.ok, false);
  ok(wrong.problems.some((problem) => problem.includes("Main/never.gam")));
  const reordered = await proveWizardGroup(host.fs, [...created.written].reverse(), "New project");
  deepEqual(reordered, { ok: false, problems: ["planned Prg/start.prg, Boards/start.brd, Main/Proof.gam, wizard wrote Main/Proof.gam, Boards/start.brd, Prg/start.prg"] });
});

test("the wizard-group proof rejects missing or tampered written receipts even when destination bytes exist", async () => {
  const { fs } = createMemoryPlatformServices();
  const created = await createNewProject(fs, { gameName: "Proof Quest", mainFile: "Proof.gam", starters: [] }, undefined, createProjectWizardHistory(fs, "memory-project"));
  ok(created.ok);
  const groups = await fs.list(".tkr-history/progress");
  ok(groups.ok);
  const directory = `.tkr-history/progress/${groups.value[0]!.name}`;
  const listed = await fs.list(directory);
  ok(listed.ok);
  const originalPath = `${directory}/${listed.value[0]!.name}`;
  const encoded = await fs.read(originalPath);
  ok(encoded.ok);
  const receipt = JSON.parse(new TextDecoder().decode(encoded.value)) as { file: { after: string; status: string } };
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const latest = `${directory}/10.json`;
  ok((await fs.rename(originalPath, latest)).ok);
  ok((await fs.write(`${directory}/9.json`, encode({ ...receipt, file: { ...receipt.file, status: "writing" } }))).ok);
  deepEqual(await proveWizardGroup(fs, created.written, "New project"), { ok: true, problems: [] }, "10.json supersedes 9.json");

  ok((await fs.delete(latest)).ok);
  deepEqual(await proveWizardGroup(fs, created.written, "New project"), {
    ok: false, problems: ["the wizard group contains a destination that did not finish writing"],
  });

  ok((await fs.write(latest, encode({ ...receipt, file: { ...receipt.file, after: "0".repeat(64) } }))).ok);
  deepEqual(await proveWizardGroup(fs, created.written, "New project"), {
    ok: false, problems: ["Main/Proof.gam was not registered with the hash of its bytes"],
  });
});


test("wizard progress accepts only captured checkpoint dependencies", async () => {
  for (const schema of [2, 3] as const) {
    const before = {
      path: "Main/Proof.gam", before: null, after: "a".repeat(64), status: "pending" as const, writeReceipt: false, message: null,
      dependsOn: ["Prg/start.prg"], retainedSlots: [1, 2] as const,
    };
    const manifest = {
      schema,
      writeMode: schema === 3 ? "create-only" : "replace",
      creationPolicy: schema === 3 ? "native-region-brush" : null,
      curationOwner: null,
      curationPurpose: null,
      id: `group-${schema}`,
      reason: "before-wizard", time: "", name: "New project", restores: null, files: [before], uncovered: [],
    } as CheckpointGroup;
    const event = (dependsOn: string[]) => JSON.stringify({
      recordType: "file-progress", version: 1, id: manifest.id, schema,
      writeMode: manifest.writeMode, creationPolicy: manifest.creationPolicy,
      file: { ...before, status: "written", writeReceipt: true, dependsOn },
    });
    const replay = async (dependsOn: string[]) => replayWizardProgress(manifest, ["1.json"], async () => event(dependsOn));
    const snapshot = (dependsOn: string[]) => JSON.stringify({
      schema, id: manifest.id, reason: manifest.reason, time: manifest.time, name: manifest.name,
      restores: manifest.restores, files: [{ ...before, status: "written", writeReceipt: true, dependsOn }], uncovered: manifest.uncovered,
      ...(schema === 3 ? { writeMode: manifest.writeMode, creationPolicy: manifest.creationPolicy } : {}),
    });
    const replaySnapshot = async (dependsOn: string[]) => replayWizardProgress(manifest, ["1.json"], async () => snapshot(dependsOn));
    deepEqual((await replay(["Prg/start.prg"]))[0]?.status, "written", `schema ${schema} accepts its captured event dependencies`);
    deepEqual((await replay(["Prg/ghost.prg"]))[0]?.status, "pending", `schema ${schema} rejects changed event dependencies`);
    deepEqual((await replaySnapshot(["Prg/start.prg"]))[0]?.status, "written", `schema ${schema} accepts its captured snapshot dependencies`);
    deepEqual((await replaySnapshot(["Prg/ghost.prg"]))[0]?.status, "pending", `schema ${schema} rejects changed snapshot dependencies`);
  }
});

test("schema-1 wizard receipts reject even an empty dependency field", async () => {
  const { fs } = createMemoryPlatformServices();
  const created = await createNewProject(fs, { gameName: "Proof Quest", mainFile: "Proof.gam", starters: [] }, undefined, createProjectWizardHistory(fs, "memory-project"));
  ok(created.ok);
  const groups = await fs.list(".tkr-history/progress");
  ok(groups.ok);
  const directory = `.tkr-history/progress/${groups.value[0]!.name}`;
  const listed = await fs.list(directory);
  ok(listed.ok);
  const progressPath = `${directory}/${listed.value[0]!.name}`;
  const bytes = await fs.read(progressPath);
  ok(bytes.ok);
  const receipt = JSON.parse(new TextDecoder().decode(bytes.value)) as { file: { dependsOn?: string[] } };
  const tampered = new TextEncoder().encode(JSON.stringify({ ...receipt, file: { ...receipt.file, dependsOn: [] } }));
  ok((await fs.write(progressPath, tampered)).ok);
  deepEqual(await proveWizardGroup(fs, created.written, "New project"), {
    ok: false,
    problems: ["Main/Proof.gam was not registered with the hash of its bytes", "the wizard group contains a destination that did not finish writing"],
  });
});

test("raw progress rejects present-null optional metadata in receipts and captures", async () => {
  const base = {
    path: "Main/Proof.gam", before: null, after: "a".repeat(64), status: "pending" as const, message: null,
  };
  const makeManifest = (schema: 1 | 2 | 3, metadata: Record<string, unknown> = {}): CheckpointGroup => ({
    schema,
    writeMode: "replace",
    creationPolicy: null,
    id: `null-metadata-${schema}`,
    reason: "before-wizard", time: "", name: "New project", restores: null,
    files: [{ ...base, ...(schema === 2 ? { dependsOn: ["Prg/start.prg"] } : {}), ...metadata } as typeof base],
    uncovered: [],
  } as unknown as CheckpointGroup);
  const recordText = (manifest: CheckpointGroup, file: unknown, snapshot: boolean): string => JSON.stringify(snapshot
    ? {
      schema: manifest.schema, id: manifest.id, reason: manifest.reason, time: manifest.time,
      name: manifest.name, restores: manifest.restores, files: [file], uncovered: manifest.uncovered,
      ...(manifest.schema === 3 ? { writeMode: manifest.writeMode, creationPolicy: manifest.creationPolicy } : {}),
    }
    : {
      recordType: "file-progress", version: 1, id: manifest.id, schema: manifest.schema,
      writeMode: "replace", creationPolicy: null, file,
    });
  const replay = (manifest: CheckpointGroup, file: unknown, snapshot: boolean) =>
    replayWizardProgress(manifest, ["1.json"], async () => recordText(manifest, file, snapshot));

  for (const schema of [1, 2, 3] as const) {
    const manifest = makeManifest(schema);
    const planned = manifest.files[0]!;
    const written = { ...planned, status: "written" as const };
    for (const snapshot of [false, true]) {
      deepEqual((await replay(manifest, written, snapshot))[0]?.status, "written", `schema ${schema} accepts absent optional fields`);
      for (const field of ["dependsOn", "retainedSlots"]) {
        const malformedReceipt = { ...written, [field]: null };
        deepEqual((await replay(manifest, malformedReceipt, snapshot))[0]?.status, "pending", `schema ${schema} rejects ${field}: null in progress`);
        const malformedManifest = makeManifest(schema, { [field]: null });
        deepEqual((await replay(malformedManifest, written, snapshot))[0]?.status, "pending", `schema ${schema} rejects ${field}: null in capture`);
      }
    }
  }
});

test("the restore lifecycle proof saves, restores and restores the restore on a real workspace", async () => {
  const host = createMemoryPlatformServices({ files: { "Main/Proof.gam": new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/versions/main/main_minor9.gam", import.meta.url))) } });
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: host });
  const result = await proveRestoreLifecycle(workspace, "Main/Proof.gam", (document, title) => { document.apply({ type: "set-game-title", title } as never); });
  deepEqual(result, { ok: true, problems: [] });
  workspace.dispose();
});
