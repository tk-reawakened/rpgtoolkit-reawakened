import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import type { CheckpointTarget } from "@tk-reawakened/editor-model";
import { checkpointArtworkSourceRevision } from "../src/artwork-source-checkpoint.ts";

const outerPath = "Art/outer.tkrart";

const nestedPath = "Art/inner.tkrart";
const payloadPath = `.tkr-artwork-pixels/${"1".repeat(64)}.png`;
const outerSource = [
  "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [2, 2]",
  "layers:", "  - {id: ink, name: Ink, visible: true, opacity: 255}",
  "regions:", "  - {id: whole, name: Whole}",
  "frames:", "  - id: still", "    name: Still", "    durationMs: 120",
  `    cels: [ {layer: ink, png: ${payloadPath}, offset: [0, 0]} ]`,
  "    regions:", "      - {region: whole, rect: [0, 0, 2, 2]}",
  "    recipe:", "      inputs:", `        - {sample: {source: ${nestedPath}, frame: still, region: whole}, offset: [0, 0]}`,
  "    overrides: []", "retired: {layers: [], frames: [], regions: []}", "",
].join("\n");
const nestedSource = [
  "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [2, 2]",
  "layers:", "  - {id: ink, name: Ink, visible: true, opacity: 255}",
  "regions:", "  - {id: whole, name: Whole}",
  "frames:", "  - id: still", "    name: Still", "    durationMs: 120", "    cels: []",
  "    regions:", "      - {region: whole, rect: [0, 0, 2, 2]}",
  "    recipe: null", "    overrides: []", "retired: {layers: [], frames: [], regions: []}", "",
].join("\n");

test("artwork checkpoints resolve dependency spelling before reading and capturing it", async () => {
  const files = new Map([
    [outerPath, new TextEncoder().encode(outerSource)],
    ["Art/Inner.tkrart", new TextEncoder().encode(nestedSource)],
    [payloadPath, new Uint8Array([1, 2, 3])],
  ]);
  const readPaths: string[] = [];
  let captured: readonly CheckpointTarget[] = [];
  const checkpoint = await checkpointArtworkSourceRevision(outerPath, files.get(outerPath)!, {
    async resolveProjectPath(path) {
      const stored = [...files.keys()].find((candidate) => candidate.toLowerCase() === path.toLowerCase());
      return { path: stored ?? path, exists: stored !== undefined };
    },
    async statProject(path) {
      const bytes = files.get(path);
      return bytes === undefined ? null : { kind: "file", size: bytes.byteLength };
    },
    async readProjectBounded(path, maxBytes) {
      readPaths.push(path);
      const bytes = files.get(path);
      if (bytes === undefined || bytes.byteLength > maxBytes) throw new Error(`Unexpected bounded read for ${path}.`);
      return bytes;
    },
    async createNamedCheckpoint(_name, targets) {
      captured = targets;
      return { ok: true, value: { files: targets.map(({ path }) => ({ path, status: "written" })) } };
    },
  });
  ok(checkpoint.ok);
  deepEqual(readPaths, [payloadPath, "Art/Inner.tkrart"]);
  deepEqual(captured.map(({ path }) => path).sort(), [payloadPath, "Art/Inner.tkrart", outerPath].sort());
  equal(captured.find(({ path }) => path === "Art/Inner.tkrart")?.expectedBefore, files.get("Art/Inner.tkrart"));
});

test("artwork checkpoints preserve an absent authored dependency as absent without reading it", async () => {
  const files = new Map([
    [outerPath, new TextEncoder().encode(outerSource)],
    [payloadPath, new Uint8Array([1, 2, 3])],
  ]);
  const readPaths: string[] = [];
  let captured: readonly CheckpointTarget[] = [];
  const checkpoint = await checkpointArtworkSourceRevision(outerPath, files.get(outerPath)!, {
    async resolveProjectPath(path) {
      const stored = [...files.keys()].find((candidate) => candidate.toLowerCase() === path.toLowerCase());
      return { path: stored ?? path, exists: stored !== undefined };
    },
    async statProject(path) {
      const bytes = files.get(path);
      return bytes === undefined ? null : { kind: "file", size: bytes.byteLength };
    },
    async readProjectBounded(path, maxBytes) {
      readPaths.push(path);
      const bytes = files.get(path);
      if (bytes === undefined || bytes.byteLength > maxBytes) throw new Error(`Unexpected bounded read for ${path}.`);
      return bytes;
    },
    async createNamedCheckpoint(_name, targets) {
      captured = targets;
      return { ok: true, value: { files: targets.map(({ path }) => ({ path, status: "written" })) } };
    },
  });

  ok(checkpoint.ok);
  equal(readPaths.join(","), payloadPath);
  equal(captured.find(({ path }) => path === nestedPath)?.expectedBefore, null);
});

test("artwork checkpoints treat pre.2 local recolour overrides as instructions, not PNG references", async () => {
  const manifest = new TextEncoder().encode([
    "contract: artwork-source", "version: 1.0.0-pre.2", "canvas: [2, 1]", "layers: []", "regions: []", "frames:",
    "  - {id: still, name: Still, durationMs: 100, cels: [], regions: [], recipe: null,",
    "     overrides: [{rect: [0, 0, 2, 1], recolour: [{from: [1, 2, 3], to: [4, 5, 6]}]}]}",
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n"));
  let captured: readonly CheckpointTarget[] = [];
  const checkpoint = await checkpointArtworkSourceRevision(outerPath, manifest, {
    async resolveProjectPath(path) {
      return { path, exists: path === outerPath };
    },
    async statProject(path) {
      return path === outerPath ? { kind: "file", size: manifest.byteLength } : null;
    },
    async readProjectBounded() {
      throw new Error("Instruction-only recolour has no payload to read.");
    },
    async createNamedCheckpoint(_name, targets) {
      captured = targets;
      return { ok: true, value: { files: targets.map(({ path }) => ({ path, status: "written" })) } };
    },
  });
  ok(checkpoint.ok);
  deepEqual(captured.map(({ path }) => path), [outerPath]);
});

test("artwork checkpoints reject an oversized dependency before opening it", async () => {
  const manifest = new TextEncoder().encode(outerSource);
  let didRead = false;
  const checkpoint = await checkpointArtworkSourceRevision(outerPath, manifest, {
    async resolveProjectPath(path) {
      return { path, exists: true };
    },
    async statProject(path) {
      return path === payloadPath ? { kind: "file", size: 128 * 1024 * 1024 + 1 } : { kind: "file", size: manifest.byteLength };
    },
    async readProjectBounded() {
      didRead = true;
      return new Uint8Array();
    },
    async createNamedCheckpoint() {
      return { ok: true, value: { files: [] } };
    },
  });

  if (checkpoint.ok) throw new Error("Oversized payload unexpectedly checkpointed.");
  ok(checkpoint.message.includes("134217728-byte"));
  equal(didRead, false);
});
