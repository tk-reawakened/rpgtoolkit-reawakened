import { deepEqual, equal, notEqual } from "node:assert/strict";
import { test } from "node:test";
import { createFolderProject } from "../src/index.ts";

const emptyRoot = {
  kind: "directory",
  async *entries() {},
  async getDirectoryHandle() {
    throw new DOMException("Not found", "NotFoundError");
  },
  async getFileHandle() {
    throw new DOMException("Not found", "NotFoundError");
  },
} as unknown as FileSystemDirectoryHandle;

test("browser marks stay with the owning game while views switch and reopen in one project folder", () => {
  const project = createFolderProject(emptyRoot, { id: "web:shared-folder", name: "Shared folder" });
  equal(project.services.capabilities.has("artworkSourceRecipeEditing"), true, "writable browser projects enable recipe editing");

  const gameAView = project.browserSessionForGame("Games/A/main.gam");
  gameAView.update({ autotileMarks: ["Tiles/a.tst"] });
  const gameBView = project.browserSessionForGame("Games/B/main.gam");
  gameBView.update({ autotileMarks: ["Tiles/b.tst"] });

  notEqual(gameAView, gameBView, "distinct owning games get distinct sessions");
  deepEqual(gameAView.getSnapshot().autotileMarks, ["Tiles/a.tst"]);
  deepEqual(gameBView.getSnapshot().autotileMarks, ["Tiles/b.tst"]);

  const reopenedA = project.browserSessionForGame("Games/A/main.gam");
  equal(reopenedA, gameAView, "returning to a game reuses its session after the other view was active");
  deepEqual(reopenedA.getSnapshot().autotileMarks, ["Tiles/a.tst"], "closing and reopening a view retains that game's marks");
  equal(project.browserSessionForGame("Games/B/main.gam"), gameBView, "the other game's session also survives switching away");
  notEqual(project.browserSessionForGame(null), gameAView, "an ownerless view does not share a game's session");
});

test("a folder project's bounded reads preserve bytes, limits and the active project lifetime", async () => {
  const blob = new Blob([new Uint8Array([7, 8, 9])]);
  let opens = 0;
  const root = {
    ...emptyRoot,
    async getFileHandle(name: string) {
      if (name !== "pixels.bin") throw new DOMException("Not found", "NotFoundError");
      opens++;
      return { getFile: async () => blob };
    },
  } as unknown as FileSystemDirectoryHandle;
  const project = createFolderProject(root, { id: "web:bounded", name: "Bounded" });
  const signal = new AbortController().signal;
  try {
    const result = await project.services.fs.readProjectBounded(project.project.id, "pixels.bin", 3, signal);
    equal(result.ok, true, result.ok ? undefined : result.error.message);
    if (result.ok) deepEqual([...result.value], [7, 8, 9]);
    const overflow = await project.services.fs.readProjectBounded(project.project.id, "pixels.bin", 2, signal);
    equal(overflow.ok, false);
    if (!overflow.ok) equal(overflow.error.message.includes("bounded read limit"), true);
    const before = opens;
    equal((await project.services.fs.readProjectBounded("web:other", "pixels.bin", 3, signal)).ok, false);
    project.deactivate();
    equal((await project.services.fs.readProjectBounded(project.project.id, "pixels.bin", 3, signal)).ok, false);
    equal(opens, before, "retired or foreign project requests never reopen the folder");
  } finally { project.deactivate(); }
});
