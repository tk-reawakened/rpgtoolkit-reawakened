import assert from "node:assert/strict";
import test from "node:test";

import { gameFilesFromArguments, projectAssociationGuidance, projectMainLocation } from "../src/project-entry.ts";

test("a .gam under Main resolves only to that game's containing project", () => {
  assert.deepEqual(projectMainLocation("/games/example/Main/start.gam"), {
    folder: "/games/example",
    mainPath: "Main/start.gam",
  });
  assert.equal(projectMainLocation("/games/example/start.gam"), null);
  assert.equal(projectMainLocation("/games/example/Main/start.txt"), null);
});

test("startup arguments select .gam files and ignore flags or unrelated paths", () => {
  assert.deepEqual(gameFilesFromArguments([
    "/Applications/TK Reawakened.app",
    "--user-data-dir",
    "/tmp/profile",
    "/games/example/Main/start.GAM",
    "/games/example/Main/readme.txt",
  ]), ["/games/example/Main/start.GAM"]);
});

test("association guidance leaves the OS choice to the user and scopes supported packages", () => {
  const mac = projectAssociationGuidance("darwin", true, false, false);
  assert.equal(mac.available, true);
  assert.match(mac.message, /does not change it/);

  assert.equal(projectAssociationGuidance("win32", true, true, false).available, false);
  assert.equal(projectAssociationGuidance("linux", true, false, false).available, false);
  assert.equal(projectAssociationGuidance("linux", true, false, true).available, true);
});
