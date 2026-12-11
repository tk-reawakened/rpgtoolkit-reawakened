// Making an opened SoundFont the game's default (T-80, story 14.22): the change is one ordinary `apply-settings` edit of
// the main game file, so it is undoable, reaches disk only on save, and leaves every other setting and the bank itself
// alone. The bank is referenced from the owning game's Media folder and judged by the RIFF sfbk container, not its name.
import { test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { BinaryReader, readMainFile, writeMainFile, type MainFile } from "@tk-reawakened/core";
import { createMemoryPlatformServices, type MemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import {
  applyGameSoundFont,
  applyMainSettings,
  createDocumentIdentity,
  mainSettingsOf,
  openMainDocument,
  type MainDocument,
} from "../src/index.ts";
import { exampleMain } from "./fixtures.ts";

const PATH = "Main/example.gam";
const identity = createDocumentIdentity("memory-project", PATH);
const LAYOUT = { projectFolder: "" };

function ascii(text: string): Uint8Array {
  return Uint8Array.from(text, (character) => character.charCodeAt(0));
}

/** A RIFF container whose form is `sfbk`: what a SoundFont (SF2 or SF3) starts with. */
function bank(form = "sfbk"): Uint8Array {
  const bytes = new Uint8Array(20);
  bytes.set(ascii(`RIFF${String.fromCharCode(16, 0, 0, 0)}${form}`));
  return bytes;
}

function read(bytes: Uint8Array): MainFile {
  const result = readMainFile(new BinaryReader(bytes));
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

/** A main file whose default SoundFont is `old.sf2`, and nothing else changed from the example game. */
function originalBytes(): Uint8Array {
  const written = writeMainFile(applyMainSettings(read(exampleMain(9)), { defaultSoundFont: "old.sf2" }));
  if (!written.ok) throw new Error(written.error.message);
  return written.value;
}

async function opened(bytes: Uint8Array): Promise<{ readonly host: MemoryPlatformServices; readonly doc: MainDocument }> {
  const host = createMemoryPlatformServices({ files: { [PATH]: bytes } });
  const result = await openMainDocument(host.fs, identity);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return { host, doc: result.document };
}

function stored(host: MemoryPlatformServices): Uint8Array {
  const bytes = host.bytesOf(PATH);
  ok(bytes !== undefined, "the file is still there");
  return bytes;
}

test("a bank from a different folder becomes the game default as one edit, and nothing else changes", async () => {
  const original = originalBytes();
  const { host, doc } = await opened(original);
  const before = doc.getSnapshot().settings;
  equal(before.defaultSoundFont, "old.sf2");

  const bytes = bank();
  const outcome = applyGameSoundFont(doc, LAYOUT, "Media/sub/new.sf2", bytes);
  if (outcome.status !== "applied") throw new Error(JSON.stringify(outcome));
  equal(outcome.reference, "sub\\new.sf2", "the reference is the path inside Media, with backslashes");

  const after = doc.getSnapshot().settings;
  deepEqual({ ...after, defaultSoundFont: before.defaultSoundFont }, before, "every other setting is untouched");
  equal(after.defaultSoundFont, "sub\\new.sf2");
  equal(doc.getSnapshot().dirty, true);
  equal(doc.getSnapshot().edits.length, 1, "switching is one undoable edit");

  const saved = await doc.save();
  ok(saved.ok);
  const storedSettings = mainSettingsOf(read(stored(host)));
  equal(storedSettings.defaultSoundFont, "sub\\new.sf2", "the file stores exactly the reference");
  deepEqual({ ...storedSettings, defaultSoundFont: before.defaultSoundFont }, before, "saving writes no other setting");
});

test("applying the bank that is already the default writes nothing", async () => {
  const original = originalBytes();
  const { host, doc } = await opened(original);
  applyGameSoundFont(doc, LAYOUT, "Media/new.sf2", bank());
  ok((await doc.save()).ok);
  const edits = doc.getSnapshot().edits.length;
  const bytesBefore = stored(host).slice();

  const outcome = applyGameSoundFont(doc, LAYOUT, "Media/new.sf2", bank());
  deepEqual(outcome, { status: "already-default", message: '"new.sf2" is already the game\'s default SoundFont.' });
  equal(doc.getSnapshot().edits.length, edits, "no edit is added");
  equal(doc.getSnapshot().dirty, false);
  deepEqual(stored(host), bytesBefore, "the file is not written");
});

test("undo returns the previous default", async () => {
  const { doc } = await opened(originalBytes());
  applyGameSoundFont(doc, LAYOUT, "Media/new.sf2", bank());
  equal(doc.getSnapshot().settings.defaultSoundFont, "new.sf2");
  const undone = doc.undo();
  ok(undone.ok);
  equal(doc.getSnapshot().settings.defaultSoundFont, "old.sf2", "Undo restores the previous default");
});

test("an invalid bank is refused with the documented message and nothing is written", async () => {
  const original = originalBytes();
  const { host, doc } = await opened(original);
  const outcome = applyGameSoundFont(doc, LAYOUT, "Media/broken.sf2", ascii("not a sound font"));
  deepEqual(outcome, {
    status: "not-applied",
    message: '"broken.sf2" is not a SoundFont bank: its bytes are not a RIFF sfbk container.',
  });
  equal(doc.getSnapshot().edits.length, 0, "no edit is added");
  equal(doc.getSnapshot().dirty, false);
  deepEqual(stored(host), original, "the file is not written");
});

test("a bank outside the owning game's Media folder is refused, so the game cannot reference it", async () => {
  const { doc } = await opened(originalBytes());
  const outcome = applyGameSoundFont(doc, LAYOUT, "Assets/new.sf2", bank());
  deepEqual(outcome, {
    status: "not-applied",
    message: '"new.sf2" is not in this game\'s Media folder, so the game file cannot reference it. Copy it into Media first.',
  });
  equal(doc.getSnapshot().edits.length, 0);
});

test("the same reference in different case, or with the Media prefix, is already the default", async () => {
  for (const stored of ["OLD.SF2", "Media\\old.sf2", "media/OLD.SF2"]) {
    const written = writeMainFile(applyMainSettings(read(exampleMain(9)), { defaultSoundFont: stored }));
    if (!written.ok) throw new Error(written.error.message);
    const { doc } = await opened(written.value);
    deepEqual(applyGameSoundFont(doc, LAYOUT, "Media/old.sf2", bank()), {
      status: "already-default",
      message: '"old.sf2" is already the game\'s default SoundFont.',
    }, stored);
    equal(doc.getSnapshot().edits.length, 0, stored);
  }
});

test("the bank file is only read: nothing is written at its path", async () => {
  const bytes = bank();
  const before = bytes.slice();
  const { doc, host } = await opened(originalBytes());
  applyGameSoundFont(doc, LAYOUT, "Media/new.sf2", bytes);
  ok((await doc.save()).ok);
  deepEqual(bytes, before, "the bytes the caller supplied are unchanged");
  equal(host.bytesOf("Media/new.sf2"), undefined, "no file is written where the bank would be");
});
