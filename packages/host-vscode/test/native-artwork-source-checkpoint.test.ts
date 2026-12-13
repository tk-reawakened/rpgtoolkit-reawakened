import { deepEqual, equal } from "node:assert/strict";
import { test } from "node:test";
import { createArtworkSourceRevisionCheckpoint } from "../src/native-artwork-source-checkpoint.ts";

const bytes = (value: string): Uint8Array => new TextEncoder().encode(value);
const rootPath = "Art/roof.tkrart";
const childPath = "Art/child.tkrart";
const rootPng = `.tkr-artwork-pixels/${"a".repeat(64)}.png`;
const patchPng = `.tkr-artwork-pixels/${"b".repeat(64)}.png`;
const childPng = `.tkr-artwork-pixels/${"c".repeat(64)}.png`;
const source = (frame: string, cel: string, recipe: string, overrides: string): Uint8Array => bytes(`contract: artwork-source
version: 1.0.0-pre.1
canvas: [1, 1]
layers:
  - id: ink
    name: Ink
    visible: true
    opacity: 255
regions:
  - id: full
    name: Full
frames:
  - id: ${frame}
    name: Frame
    durationMs: 100
    cels:
      - layer: ink
        png: ${cel}
        offset: [0, 0]
    regions:
      - region: full
        rect: [0, 0, 1, 1]
    recipe: ${recipe}
    overrides: ${overrides}
retired:
  layers: []
  frames: []
  regions: []
`);

const childBytes = source("base", childPng, "null", "[]");
const rootBytes = bytes(`contract: artwork-source
version: 1.0.0-pre.2
canvas: [1, 1]
layers:
  - id: ink
    name: Ink
    visible: true
    opacity: 255
regions:
  - id: full
    name: Full
frames:
  - id: idle
    name: Idle
    durationMs: 100
    cels:
      - layer: ink
        png: ${rootPng}
        offset: [0, 0]
    regions:
      - region: full
        rect: [0, 0, 1, 1]
    recipe:
      inputs:
        - sample:
            source: ${childPath}
            frame: base
            region: full
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
        - sample:
            file: Art/texture.png
            rect: [0, 0, 1, 1]
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
        - sample:
            source: Art/missing.tkrart
            frame: lost
            region: absent
          offset: [0, 0]
          transform: {flipX: false, quarterTurns: 0}
          recolour: null
    overrides:
      - png: ${patchPng}
        offset: [0, 0]
      - rect: [0, 0, 1, 1]
        recolour:
          - {from: [1, 2, 3], to: [4, 5, 6]}
retired:
  layers: []
  frames: []
  regions: []
`);

test("artwork source revision checkpoints contain referenced payloads and managed sources, not local recolours", async () => {
  const files = new Map<string, Uint8Array>([
    [childPath, childBytes], [rootPng, bytes("root-png")], [patchPng, bytes("patch-png")],
    [childPng, bytes("child-png")], ["Art/texture.png", bytes("raster-png")],
  ]);
  const reads: string[] = [];
  let captured: { readonly name: string; readonly targets: readonly { readonly path: string; readonly bytes: Uint8Array | null; readonly expectedBefore?: Uint8Array | null }[] } | undefined;

  await createArtworkSourceRevisionCheckpoint(rootPath, rootBytes, "Saved artwork source revision: Art/roof.tkrart", {
    statProject: async (path) => path === "Art" ? "directory"
      : path === rootPath || files.has(path) ? "file" : null,
    readProject: async (path) => { reads.push(path); return files.get(path) ?? null; },
    createNamedCheckpoint: async (name, targets) => { captured = { name, targets }; },
  });

  equal(captured?.name, "Saved artwork source revision: Art/roof.tkrart");
  deepEqual(captured?.targets.map((target) => target.path), [rootPath, rootPng, patchPng, childPath, "Art/texture.png", "Art/missing.tkrart", childPng]);
  equal(new Set(captured?.targets.map((target) => target.path)).size, captured?.targets.length);
  deepEqual(reads, [rootPng, patchPng, childPath, "Art/texture.png", "Art/missing.tkrart", childPng]);
  for (const target of captured?.targets ?? []) equal(target.bytes, null);
  equal(captured?.targets[0]?.expectedBefore?.byteLength, rootBytes.byteLength);
  for (const target of captured?.targets ?? []) {
    const expected = target.path === rootPath ? rootBytes : files.get(target.path) ?? null;
    deepEqual(target.expectedBefore, expected);
  }
});
test("artwork source checkpoints refuse dependency paths outside the project root", async () => {
  const unsafe = bytes(new TextDecoder().decode(rootBytes).replace("file: Art/texture.png", "file: ../texture.png"));
  let checkpointCreated = false;
  let rejected = false;
  try {
    await createArtworkSourceRevisionCheckpoint(rootPath, unsafe, "unsafe source", {
      statProject: async () => "file",
      readProject: async () => null,
      createNamedCheckpoint: async () => { checkpointCreated = true; },
    });
  } catch {
    rejected = true;
  }
  equal(rejected, true);
  equal(checkpointCreated, false);
});
test("artwork source checkpoints refuse a symbolic-link dependency before reading it", async () => {
  const reads: string[] = [];
  let checkpointCreated = false;
  let rejected = false;
  try {
    await createArtworkSourceRevisionCheckpoint(rootPath, rootBytes, "linked source", {
      statProject: async (path) => path === "Art" ? "directory" : path === "Art/texture.png" ? "link" : "file",
      readProject: async (path) => { reads.push(path); return bytes("outside target"); },
      createNamedCheckpoint: async () => { checkpointCreated = true; },
    });
  } catch {
    rejected = true;
  }
  equal(rejected, true);
  equal(reads.includes("Art/texture.png"), false);
  equal(checkpointCreated, false);
});
