import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { appImageHasAssociationEntry, gameFilesFromArguments, nativePathFromLaunchTarget, projectAssociationGuidance, projectMainLocation } from "../src/project-entry.ts";

test("a .gam under Main resolves only to that game's containing project", () => {
  assert.deepEqual(projectMainLocation("/games/example/Main/start.gam"), {
    folder: "/games/example",
    mainPath: "Main/start.gam",
  });
  assert.equal(projectMainLocation("/games/example/start.gam"), null);
  assert.equal(projectMainLocation("/games/example/Main/start.txt"), null);
  assert.deepEqual(projectMainLocation("file:///games/My%20Game/Main/start.gam"), {
    folder: "/games/My Game",
    mainPath: "Main/start.gam",
  });
});

test("startup arguments select .gam files and ignore flags or unrelated paths", () => {
  assert.deepEqual(gameFilesFromArguments([
    "/Applications/TK Reawakened.app",
    "--user-data-dir",
    "/tmp/profile",
    "/games/example/Main/start.GAM",
    "/games/example/Main/readme.txt",
  ]), ["/games/example/Main/start.GAM"]);
  assert.deepEqual(gameFilesFromArguments(["file:///games/My%20Game/Main/start.gam"]), ["/games/My Game/Main/start.gam"]);
  assert.equal(nativePathFromLaunchTarget("file://remote/share/Main/start.gam"), null);
});

test("association guidance leaves the OS choice to the user and scopes supported packages", () => {
  const mac = projectAssociationGuidance("darwin", true, false, false);
  assert.equal(mac.available, true);
  assert.match(mac.message, /does not change it/);

  assert.equal(projectAssociationGuidance("win32", true, true, false).available, false);
  assert.equal(projectAssociationGuidance("linux", true, false, false).available, false);
  assert.equal(projectAssociationGuidance("linux", true, false, true).available, true);
});

test("only a matching installed AppImage desktop entry advertises the association", () => {
  const root = mkdtempSync(join(tmpdir(), "tkr-appimage-association-"));
  const applications = join(root, "applications");
  const image = join(root, "TK Reawakened.AppImage");
  mkdirSync(applications);
  writeFileSync(image, "image");
  const entry = join(applications, "tk-reawakened-editor.desktop");
  try {
    writeFileSync(entry, `[Desktop Entry]\nName=TK Reawakened Editor\nExec="${image}" %U\nMimeType=application/x-tk-reawakened-game;\n`);
    assert.equal(appImageHasAssociationEntry(image, [applications]), true);
    writeFileSync(entry, `[Desktop Entry]\nName=TK Reawakened Editor\nExec="${image}" %U\nHidden=true\nMimeType=application/x-tk-reawakened-game;\n`);
    assert.equal(appImageHasAssociationEntry(image, [applications]), false);
    writeFileSync(entry, `[Desktop Entry]\nName=TK Reawakened Editor\nExec="${image}" %U\nMimeType=text/plain;\n`);
    assert.equal(appImageHasAssociationEntry(image, [applications]), false);
    assert.equal(appImageHasAssociationEntry(image, [join(root, "missing")]), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
