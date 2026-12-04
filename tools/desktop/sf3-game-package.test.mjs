import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { BinaryReader, loadPackage, readDistributionManifest, readMainFile } from "@tk-reawakened/core";
import { createSf3GamePackages } from "./sf3-game-package.mjs";

const root = join(import.meta.dirname, "..", "..");

test("paired desktop games carry the same MIDI and select actual SF3 and SF2 bank bytes", () => {
  const games = createSf3GamePackages(root);
  try {
    if (games.error !== undefined) throw games.error;
    const midiBytes = [];
    for (const [name, gamePath, compressed] of [
      ["SF3", games.sf3, true],
      ["SF2", games.sf2, false],
    ]) {
      const bytes = new Uint8Array(readFileSync(gamePath));
      const loaded = loadPackage({ kind: "tpk", name: `${name}.tpk`, bytes });
      assert.equal(loaded.ok, true, `${name} game package parses`);
      if (!loaded.ok) continue;
      const manifest = readDistributionManifest(loaded.value);
      assert.equal(manifest.ok, true, `${name} game manifest parses`);
      if (!manifest.ok) continue;
      const mainFile = loaded.value.files.find((file) => file.path === manifest.value.main);
      assert.ok(mainFile, `${name} package has its game main file`);
      if (mainFile === undefined) continue;
      const main = readMainFile(new BinaryReader(mainFile.bytes, mainFile.path));
      assert.equal(main.ok, true, `${name} main file parses`);
      if (!main.ok) continue;
      assert.equal(main.value.audioSettings?.defaultSoundFont, "media/game.sf2");
      const bank = loaded.value.files.find((file) => file.path === "media/game.sf2");
      assert.ok(bank, `${name} package includes the selected bank`);
      if (bank === undefined) continue;
      const expectedBank = name === "SF3"
        ? join(root, "packages", "synth", "test", "fixtures", "test-minimal.sf3")
        : join(root, "media", "soundfonts", "TK-16.sf2");
      assert.deepEqual(Buffer.from(bank.bytes), readFileSync(expectedBank), `${name} package contains the exact fixture bank`);
      const midi = loaded.value.files.find((file) => file.path.toLowerCase() === "media/vip - title2.mid");
      assert.ok(midi, `${name} package includes the startup MIDI`);
      if (midi !== undefined) midiBytes.push(Buffer.from(midi.bytes));
    }
    const missingBytes = new Uint8Array(readFileSync(games.missing));
    const missingGame = loadPackage({ kind: "tpk", name: "Missing.tpk", bytes: missingBytes });
    assert.equal(missingGame.ok, true, "the missing-bank negative-control package parses");
    if (missingGame.ok) {
      assert.equal(missingGame.value.files.some((file) => file.path.toLowerCase() === "media/game.sf2"), false,
        "the missing-bank package omits the selected bank file");
      const manifest = readDistributionManifest(missingGame.value);
      assert.equal(manifest.ok, true, "the missing-bank package manifest parses");
      if (manifest.ok) {
        const mainFile = missingGame.value.files.find((file) => file.path === manifest.value.main);
        assert.ok(mainFile, "the missing-bank package keeps the real game main file");
        if (mainFile !== undefined) {
          const main = readMainFile(new BinaryReader(mainFile.bytes, mainFile.path));
          assert.equal(main.ok, true, "the missing-bank package main file parses");
          if (main.ok) assert.equal(main.value.audioSettings?.defaultSoundFont, "media/game.sf2",
            "the missing-bank game still requests its absent bank through production settings");
        }
      }
    }
    assert.equal(midiBytes.length, 2);
    assert.deepEqual(midiBytes[0], midiBytes[1], "both production game paths use the same MIDI stimulus");
  } finally {
    rmSync(games.directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
