import { test } from "node:test";
import { deepEqual, equal, ok, throws } from "node:assert/strict";
import { createEmptyMainFile, writeMainFile } from "@tk-reawakened/core";
import { editorLaunchAssets } from "../app/editor-launch-assets.ts";

function mainBytes(projectPath = ""): Uint8Array {
  const encoded = writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, projectPath, startupPrg: "", initBoard: "" });
  if (!encoded.ok) throw new Error(encoded.error.message);
  return encoded.value;
}

test("editor player scopes a declared loose game, reuses its files, and omits neighboring games", () => {
  const questBoard = new Uint8Array([1, 2, 3]);
  const neighborBoard = new Uint8Array([4, 5, 6]);
  const input = new Map([
    ["Quest/Main/demo.gam", mainBytes()],
    ["Quest/Boards/start.brd", questBoard],
    ["Quest/Tiles/start.tst", new Uint8Array([7])],
    ["Other/Main/demo.gam", mainBytes()],
    ["Other/Boards/start.brd", neighborBoard],
  ]);
  const view = editorLaunchAssets(input, "Quest", "Quest/Main/demo.gam", "Boards/start.brd");
  equal(view.mainFile, "Main/demo.gam");
  deepEqual(view.assetRoot, { kind: "package" });
  equal(view.files.size, 3);
  equal(view.files.get("boards/start.brd"), questBoard, "scope reuses frozen launch buffers");
  ok(view.files.get("boards/start.brd") !== neighborBoard, "a sibling's colliding path cannot replace the scoped file");
  ok(!view.files.has("other/boards/start.brd"));
});

test("editor player keeps root and legacy Game asset views unchanged", () => {
  const files = new Map([["Main/demo.gam", mainBytes()], ["Game/Example/Boards/start.brd", new Uint8Array([1])]]);
  const root = editorLaunchAssets(files, "", "Main/demo.gam");
  equal(root.files, files);
  equal(root.mainFile, "Main/demo.gam");
  deepEqual(root.assetRoot, { kind: "package" });
  const game = editorLaunchAssets(files, "Game/Example", "Main/demo.gam");
  equal(game.files, files);
  equal(game.mainFile, "Main/demo.gam");
  deepEqual(game.assetRoot, { kind: "game", projectPath: "Example" });
  const trailingGame = editorLaunchAssets(files, "Game/Example/", "Main/demo.gam");
  deepEqual(trailingGame.assetRoot, { kind: "game", projectPath: "Example" });
});

test("editor player refuses malformed loose roots, nonblank Main declarations, escapes, and out-of-root scene boards", () => {
  const files = new Map([
    ["Quest/Main/demo.gam", mainBytes()],
    ["Quest/Boards/start.brd", new Uint8Array([1])],
    ["Other/Boards/start.brd", new Uint8Array([2])],
  ]);
  for (const [folder, main, board] of [
    ["../Quest", "Quest/Main/demo.gam", "Boards/start.brd"],
    ["Quest", "Other/Main/demo.gam", "Boards/start.brd"],
    ["Quest", "Quest/Main/../escape.gam", "Boards/start.brd"],
    ["Quest", "Quest/Main/demo.gam", "../Other/Boards/start.brd"],
    ["Quest", "Quest/Main/demo.gam", "../Boards/start.brd"],
    ["Quest", "Quest/Main/demo.gam", "Boards/../Main/demo.brd"],
  ]) {
    throws(() => editorLaunchAssets(files, folder!, main!, board!), /Invalid editor launch/);
  }
  throws(() => editorLaunchAssets(new Map([...files, ["/outside", new Uint8Array([3])]]), "Quest", "Quest/Main/demo.gam"), /Invalid editor launch file path/);
  throws(() => editorLaunchAssets(new Map([
    ...files,
    ["Quest/Boards/START.brd", new Uint8Array([4])],
  ]), "Quest", "Quest/Main/demo.gam"), /Colliding editor launch file path/);
  throws(() => editorLaunchAssets(new Map([["Quest/Main/demo.gam", mainBytes("Declared")]]), "Quest", "Quest/Main/demo.gam"), /does not declare the loose game folder/);
});
