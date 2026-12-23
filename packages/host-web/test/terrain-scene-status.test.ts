// The scene editor's status line is shared by actions and background asset reads (#5320).
import { equal } from "node:assert/strict";
import { test } from "node:test";
import { createTerrainSceneStatus } from "../src/terrain-scene-status.ts";

void test("an asset read with no news keeps the outcome of the save that started it", () => {
  const line: { textContent: string | null } = { textContent: null };
  const status = createTerrainSceneStatus(line, "Loading…");
  equal(line.textContent, "Loading…");
  status.reportAssets("");
  equal(line.textContent, "", "a finished read clears its own loading message");
  status.report("Scene saved and board built.");
  status.reportAssets("");
  equal(line.textContent, "Scene saved and board built.");
});

void test("an asset problem is shown once, and goes when it is solved", () => {
  const line: { textContent: string | null } = { textContent: null };
  const status = createTerrainSceneStatus(line, "Loading…");
  status.reportAssets("broken.pack: unreadable");
  equal(line.textContent, "broken.pack: unreadable");
  status.report("Scene saved and board built.");
  status.reportAssets("broken.pack: unreadable");
  equal(line.textContent, "Scene saved and board built.", "a problem already shown is not news");
  status.reportAssets("other.pack: unreadable");
  equal(line.textContent, "other.pack: unreadable");
  status.report("Scene saved and board built.");
  status.reportAssets("");
  equal(line.textContent, "Scene saved and board built.", "a solved problem that is no longer shown clears nothing");
  status.reportAssets("other.pack: unreadable");
  status.reportAssets("");
  equal(line.textContent, "");
});

void test("a retry that fails the same way says so again", () => {
  const line: { textContent: string | null } = { textContent: null };
  const status = createTerrainSceneStatus(line, "Loading…");
  status.reportAssets("Terrain asset inventory failed: offline");
  status.reportAssets("Retrying…");
  status.reportAssets("Terrain asset inventory failed: offline");
  equal(line.textContent, "Terrain asset inventory failed: offline");
});
