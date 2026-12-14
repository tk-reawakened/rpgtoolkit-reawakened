// The BASIC DEMO! title pack's provenance records (docs/design/basic-demo/title-contract.md, story 33.7 #4385).
//
// The title picture, its animation (made with ChatGPT) and its music (Flow Music Plus) are Jensen's chosen creative work.
// He confirmed on 2026-12-06 that he made them with his own AI tooling and that the applicable terms permit his CC0
// dedication. These checks keep the pack honest about that: the supplied inputs and the approved trim of the clip match the manifests,
// each file names a source, the CC0 dedication is recorded as the owner's confirmation (not as reproduced provider terms),
// and the released pack's MP4 ships as a deferred payload instead of startup JavaScript
// (release-manifest.md, "Large payloads and deferred delivery").

import { test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { parsePackManifest } from "@tk-reawakened/editor-model";
import { OUTPUTS, PACK_DIRECTORY, PACK_ID, PACK_VERSION, build } from "../basic-demo-title/author.mjs";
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
  equal(sha256(pack.get("Media/movies/basic-demo-classic.mp4")), OUTPUTS.video.sha256, "the pack uses the trimmed MP4 the owner approved");
  ok(![...pack.keys()].some((path) => path.includes("rainbow-rim") || path.includes("rainbow-wave")), "the superseded short loops are not present");
  ok(!pack.has("Media/music/title.mid"), "no substitute title cue is shipped");
  ok(![...pack.keys()].some((path) => path.includes("title-elements")), "no procedural title-element study is shipped");
});

test("the title is released with its MP4 deferred out of the startup bundle", () => {
  const catalog = JSON.parse(readFileSync(new URL("../../../content/catalog.json", import.meta.url), "utf8"));
  const entry = catalog.packs.find((pack) => pack.id === PACK_ID);
  ok(entry !== undefined, "the release catalog lists the title pack");
  equal(entry.version, PACK_VERSION);
  equal(entry.manifestSha256, sha256(Buffer.from(manifestText)), "the catalog hash is this pack.json");
  const index = JSON.parse(readFileSync(new URL("../../../content/payload-index.json", import.meta.url), "utf8"));
  const payload = index.files.find((file) => file.pack === PACK_ID && file.path === "Media/movies/basic-demo-classic.mp4");
  ok(payload !== undefined, "the payload index names the MP4");
  equal(payload.sha256, OUTPUTS.video.sha256);
  equal(payload.asset, `${PACK_ID}/Media/movies/basic-demo-classic.mp4`);
  const moduleText = readFileSync(new URL("../../../packages/editor-model/src/bundled-content.generated.ts", import.meta.url), "utf8");
  ok(moduleText.includes('deferred: {"Media/movies/basic-demo-classic.mp4"'), "the bundle carries the deferred index entry");
  const encoded = readFileSync(join(PACK_DIRECTORY, "files", "Media/movies/basic-demo-classic.mp4")).toString("base64").slice(0, 200);
  ok(!moduleText.includes(encoded), "the MP4 bytes are not embedded as base64");
});

test("every file names a recorded source and licence, and the CC0 dedication is the owner's recorded confirmation", () => {
  equal(manifest.id, PACK_ID);
  equal(manifest.version, PACK_VERSION);
  equal(manifest.kind, "library", "the title is resources and a program; the Demo's launch settings stay with the integration lane");
  equal(manifest.start, undefined);
  const licences = new Map(manifest.licences.map((licence) => [licence.id, licence]));
  const dedication = licences.get("owner-dedication");
  ok(dedication !== undefined && dedication.spdx === "CC0-1.0", "the supplied media is dedicated under CC0 1.0");
  ok(![...licences.values()].some((licence) => licence.spdx === "NOASSERTION"), "no licence is left unasserted");
  // The dedication rests on the owner's confirmations; it names each of them and does not claim to quote a provider.
  for (const fact of ["Jensen Chappell", "2026-12-06", "ChatGPT created the title MP4", "Flow music plus plan", "applicable terms permit", "relies on them", "does not set out the complete provider terms"]) {
    ok(dedication.statement.includes(fact), `the dedication records: ${fact}`);
  }
  const sources = new Map(manifest.sources.map((source) => [source.id, source]));
  for (const source of manifest.sources) ok(licences.has(source.licence), `${source.id} names a licence`);
  equal(sources.get("title-animation").method, "ai-assisted");
  ok(sources.get("title-animation").tool.includes("ChatGPT"), "the MP4 is recorded as made with ChatGPT");
  ok(sources.get("title-animation").terms.includes("title design record"), "the composition description is attributed to the design record, not asserted as an inspection");
  ok(sources.get("title-music").tool.includes("Flow Music"));
  // The wizard marks a pack as draft when its source wording says it is unrecorded or unverified; a released title must not.
  for (const source of manifest.sources) ok(!/placeholder|not recorded|not verified|unverified/i.test(`${source.modifications} ${source.terms ?? ""}`), `${source.id} reads as released, not draft`);
  for (const file of manifest.files) {
    ok(sources.has(file.source), `${file.path} names a source`);
    ok(typeof file.purpose === "string" && file.purpose.length > 10, `${file.path} says what it is`);
  }
  const supplied = manifest.files.filter((file) => file.source !== "title-program");
  ok(supplied.length > 0);
  for (const file of supplied) equal(sources.get(file.source).licence, "owner-dedication", `${file.path} is the owner's dedicated work`);
  deepEqual(manifest.files.map((file) => file.path), [...manifest.files.map((file) => file.path)].sort(), "files are listed sorted by path");
  const notice = readFileSync(join(PACK_DIRECTORY, "files", "Notices", `${PACK_ID}.md`), "utf8");
  ok(notice.includes("CC0 1.0 Universal") && notice.includes("ChatGPT") && notice.includes("Flow Music Plus"), "the notice states the dedication and its basis");
  ok(notice.includes("do not set out the complete provider terms"), "the notice does not claim the full provider terms were reproduced");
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
