import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { expandTileToRgba, readTileset } from "@tk-reawakened/core";
import { createDocumentWorkspace, createSceneBuildOwnership, createSceneBuildOwnershipStorage, prepareTerrainSceneProject } from "@tk-reawakened/editor-model";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { NATIVE_MANAGED_SCENE_PROOF_FIXTURE } from "../native-scene-proof.ts";

test("VS Code bounded-read refusal uses artwork that produces a valid native tile on a capable host", async (t) => {
  const host = createMemoryPlatformServices({ files: NATIVE_MANAGED_SCENE_PROOF_FIXTURE.files });
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: host });
  t.after(() => workspace.dispose());
  const ownership = createSceneBuildOwnership({ fs: host.fs, history: workspace.history, storage: createSceneBuildOwnershipStorage(host.fs) });
  const result = await prepareTerrainSceneProject({
    ownership,
    fs: host.fs,
    projectId: "memory-project",
    signal: new AbortController().signal,
    checkInputState: () => ({ ok: true }),
    scenePath: NATIVE_MANAGED_SCENE_PROOF_FIXTURE.scenePath,
  });
  ok(result.ok, result.ok ? "" : JSON.stringify(result.problems));
  const output = result.built.outputs.find(({ path }) => path === "Tiles/managed-proof.tst");
  ok(output);
  const tileset = readTileset(output.bytes);
  ok(tileset.ok);
  const tile = expandTileToRgba(tileset.value, 0);
  ok(tile.ok);
  equal(tile.value.byteLength, 32 * 32 * 4);
  deepEqual([...tile.value.subarray(0, 4)], [255, 0, 0, 255]);
  equal(tile.value[7], 0);
});
