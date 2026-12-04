import { deepEqual, rejects } from "node:assert/strict";
import { test } from "node:test";
import { createEmptyMainFile, writeMainFile } from "@tk-reawakened/editor-model/testing";
import { platformError, platformOk, type DirectoryEntry } from "@tk-reawakened/platform-services";
import { discoverVscodeTerrainSceneOwner } from "../src/terrain-scene-owner.ts";

function blankMain(): Uint8Array {
  const encoded = writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, projectPath: "", startupPrg: "", initBoard: "" });
  if (!encoded.ok) throw new Error(encoded.error.message);
  return encoded.value;
}

function entry(name: string, kind: DirectoryEntry["kind"]): DirectoryEntry {
  return { name, kind };
}

function workspace(
  directories: Readonly<Record<string, readonly DirectoryEntry[]>>,
  files: Readonly<Record<string, Uint8Array>>,
  failList?: { readonly path: string; readonly code: "io-error" | "permission-denied" },
) {
  const fs = {
    async list(path: string) {
      if (path === failList?.path) return platformError(failList.code, `Failed to list ${path}.`);
      if (files[path] !== undefined) return platformError("not-a-directory", `Not a directory: ${path}.`);
      const result = directories[path];
      return result === undefined ? platformError("not-found", `No folder ${path}.`) : platformOk(result);
    },
    async readProject(_projectId: string, path: string) {
      const result = files[path];
      return result === undefined ? platformError("not-found", `No file ${path}.`) : platformOk(result);
    },
  };
  return { fs };
}

test("scene owner discovery finds a declared loose game under a stored lowercase main directory", async () => {
  const main = blankMain();
  const { fs } = workspace({
    "": [entry("Quest", "directory")],
    Quest: [entry("main", "directory"), entry("Boards", "directory")],
    "Quest/main": [entry("loose.gam", "file")],
    "Quest/Boards": [entry("loose-proof.tkrscn", "file")],
  }, { "Quest/main/loose.gam": main });

  const owner = await discoverVscodeTerrainSceneOwner(fs, "project", "Quest/Boards/loose-proof.tkrscn");
  deepEqual(owner, { mainPath: "Quest/main/loose.gam", layout: { projectFolder: "Quest" } });
});

test("scene owner discovery ignores a sibling file named Main and preserves the root owner", async () => {
  const main = blankMain();
  const { fs } = workspace({
    "": [entry("Main", "directory"), entry("Boards", "directory")],
    Main: [entry("example.gam", "file")],
    Boards: [entry("Main", "file"), entry("root-scene.tkrscn", "file")],
  }, { "Main/example.gam": main, "Boards/Main": new Uint8Array([1]) });

  const owner = await discoverVscodeTerrainSceneOwner(fs, "project", "Boards/root-scene.tkrscn");
  deepEqual(owner, { mainPath: "Main/example.gam", layout: { projectFolder: "" } });
});

test("scene owner discovery preserves real listing failures and case-collision diagnostics", async () => {
  const failed = workspace({}, {}, { path: "", code: "io-error" });
  await rejects(discoverVscodeTerrainSceneOwner(failed.fs, "project", "Quest/Boards/scene.tkrscn"), /Failed to list/);

  const conflict = workspace({
    "": [entry("Main", "directory"), entry("main", "directory")],
  }, {});
  await rejects(discoverVscodeTerrainSceneOwner(conflict.fs, "project", "scene.tkrscn"), /Conflicting case-insensitive Main entries/);
});
