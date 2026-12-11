// Unit tests for the desktop artefact licence inventory (ADR 0013; consumer of tools/licences/desktop-inventory.mjs).
//
// `inventoryComplete` and `scanArtefact` decide whether packaging and CI accept an artefact, so they are exercised on a
// throwaway directory rather than the multi-hundred-megabyte real package. AppImage extraction is deliberately untested
// here: it needs a built AppImage and its own runtime.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { desktopInventory, inventoryComplete, scanArtefact } from "../desktop-inventory.mjs";

/** A throwaway artefact directory with the two files ADR 0013 requires. */
function artifactDirectory() {
  const directory = mkdtempSync(join(tmpdir(), "tkr-desktop-inventory-"));
  writeFileSync(join(directory, "LICENSES.chromium.html"), "<html>chromium inventory</html>\n");
  writeFileSync(join(directory, "libffmpeg.so"), "not really ffmpeg\n");
  return directory;
}

test("scanArtefact reports a complete inventory from a directory", () => {
  const directory = artifactDirectory();
  try {
    const inventory = scanArtefact(directory);
    assert.equal(inventory.source, directory);
    assert.equal(inventoryComplete(inventory), true);
    assert.deepEqual(
      inventory.files.map((file) => file.name).sort(),
      ["LICENSES.chromium.html", "libffmpeg.so"],
    );
    for (const file of inventory.files) assert.ok(file.bytes > 0, `${file.name} should have content`);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("the inventory is incomplete when either required file is missing", () => {
  const directory = artifactDirectory();
  try {
    const ffmpeg = join(directory, "libffmpeg.so");
    rmSync(ffmpeg);
    assert.equal(inventoryComplete(desktopInventory(directory)), false);

    writeFileSync(ffmpeg, "restored\n");
    assert.equal(inventoryComplete(desktopInventory(directory)), true);

    rmSync(join(directory, "LICENSES.chromium.html"));
    assert.equal(inventoryComplete(desktopInventory(directory)), false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a file that is not an AppImage is rejected", () => {
  const directory = mkdtempSync(join(tmpdir(), "tkr-desktop-inventory-"));
  const artifact = join(directory, "artifact.zip");
  writeFileSync(artifact, "not an AppImage\n");
  try {
    assert.throws(() => scanArtefact(artifact), /not a directory or an AppImage/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
