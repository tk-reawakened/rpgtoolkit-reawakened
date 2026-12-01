import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import type { CheckpointTarget } from "@tk-reawakened/editor-model";
import { createArtworkSourcePixels } from "../src/artwork-source-pixels.ts";
import { prepareArtworkSourcePublication } from "../src/artwork-source-publication.ts";

const sourcePath = "Art/test.tkrart";

function manifest(payload: string): Uint8Array {
  return new TextEncoder().encode([
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [1, 1]",
    "layers: [{id: ink, name: Ink, visible: true, opacity: 255}]", "regions: [{id: whole, name: Whole}]",
    "frames:", "  - id: still", "    name: Still", "    durationMs: 100",
    `    cels: [{layer: ink, png: ${payload}, offset: [0, 0]}]`, "    regions: [{region: whole, rect: [0, 0, 1, 1]}]",
    "    recipe: null", "    overrides: []", "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n"));
}

test("artwork publication checkpoints before writing, then verifies and reuses immutable bytes", async () => {
  const pixels = createArtworkSourcePixels({ async read(path) { throw new Error(`unexpected disk read: ${path}`); } });
  const staged = await pixels.stage({ width: 1, height: 1, pixels: new Uint8Array([7, 8, 9, 0]) });
  const payload = staged.path;
  staged.accept();
  const outgoing = manifest(payload);
  const files = new Map<string, Uint8Array>();
  const writes: string[] = [];
  let captured: readonly CheckpointTarget[] = [];
  let refuseCheckpoint = true;
  const port = {
    async resolveProjectPath(path: string) { return { path, exists: files.has(path) }; },
    async statProject(path: string) { const bytes = files.get(path); return bytes === undefined ? null : { kind: "file", size: bytes.byteLength }; },
    async readProjectBounded(path: string, max: number) {
      const bytes = files.get(path);
      if (bytes === undefined || bytes.byteLength > max) throw new Error(`unexpected bounded read: ${path}`);
      return bytes;
    },
    async createNamedCheckpoint(_name: string, targets: readonly CheckpointTarget[]) {
      captured = targets;
      return refuseCheckpoint
        ? { ok: false as const, error: { message: "checkpoint refused" } }
        : { ok: true as const, value: { files: targets.map(({ path }) => ({ path, status: "written" })) } };
    },
    async writeNewProject(path: string, bytes: Uint8Array) { writes.push(path); files.set(path, bytes.slice()); return { ok: true as const }; },
  };

  const refused = await prepareArtworkSourcePublication(sourcePath, outgoing, null, port, pixels);
  ok(!refused.ok);
  ok(refused.message.includes("checkpoint refused"));
  deepEqual(writes, []);

  refuseCheckpoint = false;
  const published = await prepareArtworkSourcePublication(sourcePath, outgoing, null, port, pixels);
  ok(published.ok);
  deepEqual(writes, [payload]);
  equal(captured.find((target) => target.path === payload)?.expectedBefore, null);

  const reused = await prepareArtworkSourcePublication(sourcePath, outgoing, null, port, pixels);
  ok(reused.ok);
  deepEqual(writes, [payload]);
  ok(reused.message?.includes(`reused: ${payload}`));
});

test("artwork publication refuses missing immutable paths without a collision-safe create-only host write", async () => {
  const pixels = createArtworkSourcePixels({ async read(path) { throw new Error(`unexpected disk read: ${path}`); } });
  const lease = await pixels.stage({ width: 1, height: 1, pixels: new Uint8Array([31, 32, 33, 0]) });
  lease.accept();
  const files = new Map<string, Uint8Array>();
  let writes = 0;
  const unsafePort = {
    async resolveProjectPath(path: string) { return { path, exists: files.has(path) }; },
    async statProject(path: string) { const bytes = files.get(path); return bytes === undefined ? null : { kind: "file", size: bytes.byteLength }; },
    async readProjectBounded(path: string, max: number) {
      const bytes = files.get(path);
      if (bytes === undefined || bytes.byteLength > max) throw new Error(`unexpected bounded read: ${path}`);
      return bytes;
    },
    async createNamedCheckpoint(_name: string, targets: readonly CheckpointTarget[]) {
      return { ok: true as const, value: { files: targets.map(({ path }) => ({ path, status: "written" })) } };
    },
    async writeProject() { writes += 1; return { ok: true as const }; },
  };
  const result = await prepareArtworkSourcePublication(sourcePath, manifest(lease.path), null, unsafePort, pixels);
  ok(!result.ok);
  ok(result.message.includes("collision-safe create-only write"));
  equal(writes, 0);
});

test("external manifest refresh is detected before checkpoint or payload writes", async () => {
  const pixels = createArtworkSourcePixels({ async read(path) { throw new Error(`unexpected disk read: ${path}`); } });
  const lease = await pixels.stage({ width: 1, height: 1, pixels: new Uint8Array([41, 42, 43, 0]) });
  lease.accept();
  const files = new Map([[sourcePath, new TextEncoder().encode("external revision")]]);
  let checkpoints = 0;
  let writes = 0;
  const port = {
    async resolveProjectPath(path: string) { return { path, exists: files.has(path) }; },
    async statProject(path: string) { const bytes = files.get(path); return bytes === undefined ? null : { kind: "file", size: bytes.byteLength }; },
    async readProjectBounded(path: string, max: number) {
      const bytes = files.get(path);
      if (bytes === undefined || bytes.byteLength > max) throw new Error(`unexpected bounded read: ${path}`);
      return bytes;
    },
    async createNamedCheckpoint(_name: string, targets: readonly CheckpointTarget[]) {
      checkpoints += 1;
      return { ok: true as const, value: { files: targets.map(({ path }) => ({ path, status: "written" })) } };
    },
    async writeNewProject() { writes += 1; return { ok: true as const }; },
  };
  const result = await prepareArtworkSourcePublication(sourcePath, manifest(lease.path), new TextEncoder().encode("saved baseline"), port, pixels);
  ok(!result.ok);
  ok(result.message.includes("changed during save"));
  equal(checkpoints, 0);
  equal(writes, 0);
});
