// The BASIC DEMO! title author refuses to bless anything but the approved outputs (PR #4750 review).
//
// The pack's manifest says the MP4 and MIDI are byte-for-byte the owner's supplied files and the poster is the reviewed crop
// of his still. Each case below damages or replaces one approved output in a staged copy of the committed pack, runs the
// real author tool, and asserts that both `--check` and the writing run exit non-zero and leave every staged file as it was.
// A clean regeneration must still succeed and reproduce the committed manifest and notice exactly.

import { test } from "node:test";
import { equal, match, ok } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { deflateSync } from "node:zlib";
import { OUTPUTS, PACK_DIRECTORY, PROGRAM_PATH } from "../basic-demo-title/author.mjs";

const AUTHOR = resolve("tools/content/basic-demo-title/author.mjs");
const DERIVE = resolve("tools/content/basic-demo-title/derive.mjs");
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** A copy of the committed pack in a fresh directory. */
function stage() {
  const root = mkdtempSync(join(tmpdir(), "tkr-title-author-"));
  const copy = (directory) => {
    for (const entry of readdirSync(join(PACK_DIRECTORY, directory), { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        mkdirSync(join(root, path), { recursive: true });
        copy(path);
      } else copyFileSync(join(PACK_DIRECTORY, path), join(root, path));
    }
  };
  copy("");
  return root;
}

/** Path to bytes (a symlink as its target) for every entry under a directory. */
function snapshot(root) {
  const found = new Map();
  const walk = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      const name = relative(root, path);
      if (entry.isDirectory()) walk(path);
      else if (entry.isSymbolicLink()) found.set(name, `link:${path}`);
      else found.set(name, sha256(readFileSync(path)));
    }
  };
  walk(root);
  return found;
}

const author = (pack, ...args) => spawnSync(process.execPath, [AUTHOR, ...args], { env: { ...process.env, TKR_CONTENT_PACK_DIR: pack }, encoding: "utf8" });
const output = (result) => `${result.stdout}${result.stderr}`;
const outputPath = (pack, path) => join(pack, "files", ...path.split("/"));

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** A well-formed, solid-black RGB PNG of the given size. */
function png(width, height) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.byteLength);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc(height * (1 + width * 3));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

/** The smallest well-formed MP4: a file-type box and an empty free box. */
const miniMp4 = () => Buffer.concat([Buffer.from([0, 0, 0, 16]), Buffer.from("ftypisom", "latin1"), Buffer.alloc(4), Buffer.from([0, 0, 0, 8]), Buffer.from("free", "latin1")]);

/** The smallest well-formed Standard MIDI File: one track holding only end-of-track. */
const miniMidi = () => Buffer.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0x01, 0xe0, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, 4, 0, 0xff, 0x2f, 0]);

const flipOneByte = (path) => {
  const bytes = readFileSync(path);
  bytes[Math.floor(bytes.byteLength / 2)] ^= 0x01;
  writeFileSync(path, bytes);
};

const cases = [
  ["a missing poster", (pack) => rmSync(outputPath(pack, OUTPUTS.poster.path)), OUTPUTS.poster.path],
  ["a missing MP4", (pack) => rmSync(outputPath(pack, OUTPUTS.video.path)), OUTPUTS.video.path],
  ["a missing MIDI", (pack) => rmSync(outputPath(pack, OUTPUTS.midi.path)), OUTPUTS.midi.path],
  ["a missing start-up program", (pack) => rmSync(outputPath(pack, PROGRAM_PATH)), PROGRAM_PATH],
  ["an empty start-up program", (pack) => writeFileSync(outputPath(pack, PROGRAM_PATH), ""), PROGRAM_PATH],
  ["a valid replacement poster of the approved size", (pack) => writeFileSync(outputPath(pack, OUTPUTS.poster.path), png(OUTPUTS.poster.width, OUTPUTS.poster.height)), OUTPUTS.poster.path],
  ["a valid poster of another size", (pack) => writeFileSync(outputPath(pack, OUTPUTS.poster.path), png(1, 1)), OUTPUTS.poster.path],
  ["a poster with one altered byte", (pack) => flipOneByte(outputPath(pack, OUTPUTS.poster.path)), OUTPUTS.poster.path],
  ["a valid replacement MP4", (pack) => writeFileSync(outputPath(pack, OUTPUTS.video.path), miniMp4()), OUTPUTS.video.path],
  ["an MP4 with one altered byte", (pack) => flipOneByte(outputPath(pack, OUTPUTS.video.path)), OUTPUTS.video.path],
  ["a valid replacement MIDI", (pack) => writeFileSync(outputPath(pack, OUTPUTS.midi.path), miniMidi()), OUTPUTS.midi.path],
  ["a MIDI with one altered byte", (pack) => flipOneByte(outputPath(pack, OUTPUTS.midi.path)), OUTPUTS.midi.path],
  ["a symlink standing in for the MP4", (pack) => {
    const path = outputPath(pack, OUTPUTS.video.path);
    const original = join(pack, "original.mp4");
    copyFileSync(path, original);
    rmSync(path);
    symlinkSync(original, path);
  }, OUTPUTS.video.path],
  ["an unapproved extra file", (pack) => writeFileSync(outputPath(pack, "Media/movies/extra.mp4"), miniMp4()), "Media/movies/extra.mp4"],
];

for (const [name, damage, named] of cases) {
  for (const mode of ["--check", "write"]) {
    test(`${mode === "write" ? "the writing run" : "--check"} refuses ${name} and changes nothing`, () => {
      const pack = stage();
      try {
        damage(pack);
        const before = snapshot(pack);
        const result = author(pack, ...(mode === "write" ? [] : [mode]));
        ok(result.status !== 0, `exits non-zero\n${output(result)}`);
        ok(output(result).includes(named), `names ${named}\n${output(result)}`);
        const after = snapshot(pack);
        equal(after.size, before.size, "no file was added or removed");
        for (const [path, digest] of before) equal(after.get(path), digest, `${path} is untouched`);
      } finally {
        rmSync(pack, { recursive: true, force: true });
      }
    });
  }
}

test("--check passes on the committed pack and reports nothing to change", () => {
  const pack = stage();
  try {
    const before = snapshot(pack);
    const result = author(pack, "--check");
    equal(result.status, 0, output(result));
    match(output(result), /current/);
    equal(JSON.stringify([...snapshot(pack)]), JSON.stringify([...before]));
  } finally {
    rmSync(pack, { recursive: true, force: true });
  }
});

test("a clean regeneration from the approved outputs rewrites the committed manifest and notice exactly", () => {
  const pack = stage();
  try {
    const committed = snapshot(pack);
    rmSync(join(pack, "pack.json"));
    rmSync(outputPath(pack, "Notices/basic-demo-title.md"));
    const written = author(pack);
    equal(written.status, 0, output(written));
    const regenerated = snapshot(pack);
    equal(regenerated.size, committed.size);
    for (const [path, digest] of committed) equal(regenerated.get(path), digest, `${path} is regenerated byte for byte`);
    const checked = author(pack, "--check");
    equal(checked.status, 0, output(checked));
  } finally {
    rmSync(pack, { recursive: true, force: true });
  }
});

// Needs FFmpeg on PATH, as derive.mjs itself does. It proves the pinned poster hash is what the documented crop produces.
test("derive.mjs rebuilds the approved poster, MP4 and MIDI, and the author then accepts them", () => {
  const pack = stage();
  try {
    for (const path of [OUTPUTS.poster.path, OUTPUTS.video.path, OUTPUTS.midi.path]) rmSync(outputPath(pack, path));
    const derived = spawnSync(process.execPath, [DERIVE], { env: { ...process.env, TKR_TITLE_FILES_DIR: join(pack, "files") }, encoding: "utf8" });
    equal(derived.status, 0, output(derived));
    ok(lstatSync(outputPath(pack, OUTPUTS.poster.path)).isFile());
    equal(sha256(readFileSync(outputPath(pack, OUTPUTS.poster.path))), OUTPUTS.poster.sha256, "the derived poster is the reviewed one");
    const checked = author(pack, "--check");
    equal(checked.status, 0, output(checked));
  } finally {
    rmSync(pack, { recursive: true, force: true });
  }
});
