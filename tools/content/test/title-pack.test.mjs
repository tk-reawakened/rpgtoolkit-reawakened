// The BASIC DEMO! title pack's provenance records (docs/design/basic-demo/title-contract.md, story 33.7 #4385).
//
// The title picture, its animation and its music are Jensen's chosen creative work, made with third-party services, and
// their distribution terms are not established. These checks keep the committed pack honest about that: the supplied
// inputs and unchanged clip match the manifests, each file names a source, and nothing claims CC0 for the owner's work.

import { test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { parsePackManifest } from "@tk-reawakened/editor-model";
import { PACK_DIRECTORY, PACK_ID, PACK_VERSION, build } from "../basic-demo-title/author.mjs";
import { INPUTS, SOURCE_DIRECTORY, verifyInputs } from "../basic-demo-title/derive.mjs";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const manifestText = readFileSync(join(PACK_DIRECTORY, "pack.json"), "utf8");
const parsed = parsePackManifest(manifestText);
if (!parsed.ok) throw new Error(parsed.problems.join(" "));
const manifest = parsed.manifest;

test("the committed manifest and notice are exactly what the files on disk produce", () => {
  const rebuilt = build(PACK_DIRECTORY);
  equal(manifestText, rebuilt.manifestText, "pack.json is current; run node tools/content/basic-demo-title/author.mjs");
  deepEqual(Buffer.from(readFileSync(join(PACK_DIRECTORY, "files", "Notices", `${PACK_ID}.md`))), Buffer.from(rebuilt.noticeBytes), "the notice is current");
});

test("the supplied inputs are the ones the pack was derived from, and none of them is edited", () => {
  deepEqual(verifyInputs(), [], "the supplied still, MP4 and MIDI still match their recorded SHA-256");
  const pack = new Map(manifest.files.map((file) => [file.path, readFileSync(join(PACK_DIRECTORY, "files", ...file.path.split("/")))]));
  const midi = pack.get("Media/music/neon-classic-rebalanced.mid");
  ok(midi !== undefined);
  deepEqual(Buffer.from(midi), Buffer.from(readFileSync(join(SOURCE_DIRECTORY, INPUTS.midi.file))), "the chosen MIDI is a byte-for-byte copy");
  equal(sha256(pack.get("Media/movies/basic-demo-classic.mp4")), INPUTS.video.sha256, "the draft uses the entire approved MP4, not extracted frames");
  ok(![...pack.keys()].some((path) => path.includes("rainbow-rim") || path.includes("rainbow-wave")), "the superseded short loops are not present");
  ok(!pack.has("Media/music/title.mid"), "no substitute title cue is shipped");
  ok(![...pack.keys()].some((path) => path.includes("title-elements")), "no procedural title-element study is shipped");
});

test("the owner-supplied title does not enter the release catalog", () => {
  const catalog = JSON.parse(readFileSync(new URL("../../../content/catalog.json", import.meta.url), "utf8"));
  ok(!JSON.stringify(catalog).includes(PACK_ID), "the draft is absent from the release catalog");
});

test("every file names a recorded source and licence, and the owner's work is not claimed as CC0", () => {
  equal(manifest.id, PACK_ID);
  equal(manifest.version, PACK_VERSION);
  equal(manifest.kind, "library", "the title is resources and a program; the Demo's launch settings stay with the integration lane");
  equal(manifest.start, undefined);
  const licences = new Map(manifest.licences.map((licence) => [licence.id, licence]));
  ok(licences.has("owner-supplied") && licences.get("owner-supplied").spdx === "NOASSERTION", "the supplied media carries an unasserted licence");
  ok(![...licences.values()].some((licence) => licence.spdx === "CC0-1.0"), "nothing in this pack is recorded as CC0");
  const sources = new Map(manifest.sources.map((source) => [source.id, source]));
  for (const source of manifest.sources) ok(licences.has(source.licence), `${source.id} names a licence`);
  for (const file of manifest.files) {
    ok(sources.has(file.source), `${file.path} names a source`);
    ok(typeof file.purpose === "string" && file.purpose.length > 10, `${file.path} says what it is`);
  }
  const supplied = manifest.files.filter((file) => file.source !== "title-derivation" && file.source !== "title-program");
  ok(supplied.length > 0);
  for (const file of supplied) equal(sources.get(file.source).licence, "owner-supplied", `${file.path} is the owner's work`);
  deepEqual(manifest.files.map((file) => file.path), [...manifest.files.map((file) => file.path)].sort(), "files are listed sorted by path");
});

test("the pack's recorded hashes are the bytes on disk, and the notice is one of its files", () => {
  const listed = new Set(manifest.files.map((file) => file.path));
  const walk = (directory) => {
    const found = [];
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) found.push(...walk(path));
      else found.push(relative(join(PACK_DIRECTORY, "files"), path).split("\\").join("/"));
    }
    return found;
  };
  deepEqual(walk(join(PACK_DIRECTORY, "files")).sort(), [...listed].sort(), "every file on disk is listed and nothing else is");
  for (const file of manifest.files) {
    const bytes = readFileSync(join(PACK_DIRECTORY, "files", ...file.path.split("/")));
    equal(bytes.byteLength, file.bytes, `${file.path} is ${file.bytes} bytes`);
    equal(sha256(bytes), file.sha256, `${file.path} matches its recorded SHA-256`);
  }
  ok(listed.has(`Notices/${PACK_ID}.md`), "the notice travels with the pack");
  ok(statSync(join(PACK_DIRECTORY, "files", "Prg", "title.prg")).isFile(), "the start-up program is in the pack");
});
