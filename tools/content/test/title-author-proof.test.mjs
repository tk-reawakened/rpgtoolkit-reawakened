// The BASIC DEMO! title author refuses to bless anything but the approved outputs (PR #4750 review).
//
// The pack's manifest says the MP4 and MIDI are byte-for-byte the owner's supplied files and the poster is the reviewed crop
// of his still. Each case below damages or replaces one approved output, or puts a symlink (including a dangling one) or a
// wrong destination type in the pack's path, then runs the real author tool and asserts that both `--check` and the writing
// run exit non-zero and leave every staged file (and every symlink target) exactly as it was. A malformed second destination
// is checked before the first output is written, and the manual derive check compares against the approved pins.
// A clean regeneration must still succeed and reproduce the committed manifest and notice exactly. Nothing here needs FFmpeg:
// the poster is gated by its pinned approved hash. That `derive.mjs` still reproduces the poster is checked by hand with
// `node tools/content/basic-demo-title/verify-derive.mjs`.

import { test } from "node:test";
import { deepEqual, equal, match, ok } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { deflateSync } from "node:zlib";
import { OUTPUTS, PACK_DIRECTORY, PROGRAM_PATH } from "../basic-demo-title/author.mjs";
import { PINNED, compareDerived } from "../basic-demo-title/verify-derive.mjs";

const AUTHOR = resolve("tools/content/basic-demo-title/author.mjs");
const VERIFY_DERIVE = resolve("tools/content/basic-demo-title/verify-derive.mjs");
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

/** Every entry under a directory: a directory, a regular file's hash, or a symlink's target and that target's hash. */
function snapshot(root) {
  const found = new Map();
  const walk = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      const name = relative(root, path);
      if (entry.isSymbolicLink()) {
        let target = readlinkSync(path);
        try { target += `:${sha256(readFileSync(path))}`; } catch { /* a link to a directory has no bytes to compare */ }
        found.set(name, `link:${target}`);
      } else if (entry.isDirectory()) {
        found.set(`${name}/`, "dir");
        walk(path);
      } else found.set(name, sha256(readFileSync(path)));
    }
  };
  walk(root);
  return found;
}

/** The pack's snapshot plus any symlink targets that must also stay unchanged. */
function snapAll(pack, extras = []) {
  const found = snapshot(pack);
  extras.forEach((root, index) => {
    for (const [name, digest] of snapshot(root)) found.set(`target${index}:${name}`, digest);
  });
  return found;
}

function cleanup(path) {
  try {
    if (lstatSync(path).isSymbolicLink()) rmSync(path);
    else rmSync(path, { recursive: true, force: true });
  } catch { /* already gone */ }
}

/** A directory link: a junction on Windows, which needs no privilege, and a plain symlink elsewhere. */
const directoryLink = (target, path) => symlinkSync(target, path, process.platform === "win32" ? "junction" : undefined);

/**
 * Whether this host can create a real file symlink. POSIX always can; Windows needs a privilege, so it is probed rather
 * than assumed, and the cases that need one are registered only where it works (never skipped).
 */
function canCreateSymlinks() {
  if (process.platform !== "win32") return true;
  const probe = mkdtempSync(join(tmpdir(), "tkr-title-link-probe-"));
  try {
    writeFileSync(join(probe, "target.txt"), "probe");
    symlinkSync(join(probe, "target.txt"), join(probe, "link.txt"));
    return true;
  } catch {
    return false;
  } finally {
    cleanup(probe);
  }
}
const realSymlinks = canCreateSymlinks();

/** Diagnostics may print a relative path with the platform separator; compare path text with one separator. */
const slashes = (text) => text.split("\\").join("/");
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
  ["an unapproved extra file", (pack) => writeFileSync(outputPath(pack, "Media/movies/extra.mp4"), miniMp4()), "Media/movies/extra.mp4"],
  ["a symlinked pack directory", (pack) => {
    const real = `${pack}-real`;
    renameSync(pack, real);
    directoryLink(real, pack);
    return [real];
  }, "is a symlink"],
  ["a symlinked files root", (pack) => {
    const files = join(pack, "files");
    const real = join(pack, "files-real");
    renameSync(files, real);
    directoryLink(real, files);
    return [real];
  }, "files is a symlink"],
  ["a pack.json directory", (pack) => {
    rmSync(join(pack, "pack.json"));
    mkdirSync(join(pack, "pack.json"));
  }, "pack.json is a directory"],
  ["a symlinked Notices directory", (pack) => {
    const path = join(pack, "files", "Notices");
    const real = join(pack, "Notices-real");
    renameSync(path, real);
    directoryLink(real, path);
    return [real];
  }, "files/Notices is a symlink"],
  ["a Notices entry that is a file", (pack) => {
    const path = join(pack, "files", "Notices");
    rmSync(path, { recursive: true, force: true });
    writeFileSync(path, "not a directory\n");
  }, "files/Notices is not a plain file"],
];

// A file symlink needs a privilege on Windows; these cases are registered only where the host can create one (never skipped).
if (realSymlinks) {
  cases.push(
    ["a symlink standing in for the MP4", (pack) => {
      const path = outputPath(pack, OUTPUTS.video.path);
      const original = join(pack, "original.mp4");
      copyFileSync(path, original);
      rmSync(path);
      symlinkSync(original, path);
    }, OUTPUTS.video.path],
    ["a symlinked notice", (pack) => {
      const path = outputPath(pack, "Notices/basic-demo-title.md");
      const target = join(pack, "notice-target.md");
      renameSync(path, target);
      symlinkSync(target, path);
    }, "basic-demo-title.md is a symlink"],
    ["a symlinked pack.json", (pack) => {
      const path = join(pack, "pack.json");
      const target = join(pack, "pack-target.json");
      renameSync(path, target);
      symlinkSync(target, path);
    }, "pack.json is a symlink"],
  );
}

// A literal backslash in a file name only exists on POSIX; on Windows it is a path separator and the file system cannot hold
// the name, so those cases are registered on the systems where the name is representable rather than skipped elsewhere.
if (process.platform !== "win32") {
  cases.push(
    ["an extra name with a literal backslash", (pack) => writeFileSync(join(pack, "files", "Media\\extra.mp4"), miniMp4()), "Media\\extra.mp4"],
    ["a literal-backslash name that would normalize onto an approved path", (pack) => writeFileSync(join(pack, "files", "Media\\movies\\basic-demo-classic.mp4"), miniMp4()), "Media\\movies\\basic-demo-classic.mp4"],
  );
}

for (const [name, damage, named] of cases) {
  for (const mode of ["--check", "write"]) {
    test(`${mode === "write" ? "the writing run" : "--check"} refuses ${name} and changes nothing`, () => {
      const pack = stage();
      const extras = [];
      try {
        extras.push(...(damage(pack) ?? []));
        const before = snapAll(pack, extras);
        const result = author(pack, ...(mode === "write" ? [] : [mode]));
        ok(result.status !== 0, `exits non-zero\n${output(result)}`);
        ok(slashes(output(result)).includes(slashes(named)), `names ${named}\n${output(result)}`);
        const after = snapAll(pack, extras);
        equal(after.size, before.size, "no file was added or removed");
        for (const [path, digest] of before) equal(after.get(path), digest, `${path} is untouched`);
      } finally {
        cleanup(pack);
        for (const extra of extras) cleanup(extra);
      }
    });
  }
}

test("a malformed second destination stops the write before a stale or identical notice is touched", () => {
  for (const stale of ["sentinel: not the generated notice\n", null]) {
    const pack = stage();
    try {
      const notice = outputPath(pack, "Notices/basic-demo-title.md");
      if (stale !== null) writeFileSync(notice, stale);
      const old = new Date("2020-01-01T00:00:00Z");
      utimesSync(notice, old, old);
      const bytes = readFileSync(notice);
      const mtime = statSync(notice).mtimeMs;
      rmSync(join(pack, "pack.json"));
      mkdirSync(join(pack, "pack.json"));
      const result = author(pack);
      ok(result.status !== 0, output(result));
      match(output(result), /pack\.json is a directory/);
      deepEqual(readFileSync(notice), bytes, "the notice bytes are unchanged");
      equal(statSync(notice).mtimeMs, mtime, "the notice was not rewritten, even to identical bytes");
    } finally {
      cleanup(pack);
    }
  }
});

// A dangling link needs a real symlink (a junction cannot dangle), so this is registered only where the host can make one.
if (realSymlinks) test("a dangling link at a generated destination or the pack root is refused and its target is not created", () => {
  const pack = stage();
  const holder = mkdtempSync(join(tmpdir(), "tkr-title-dangling-"));
  try {
    const breakLink = (path) => {
      rmSync(path);
      const target = `${path}.absent`;
      symlinkSync(target, path);
      return target;
    };
    const noticeTarget = breakLink(outputPath(pack, "Notices/basic-demo-title.md"));
    const manifestTarget = breakLink(join(pack, "pack.json"));
    for (const mode of ["--check", "write"]) {
      const result = author(pack, ...(mode === "write" ? [] : [mode]));
      ok(result.status !== 0, output(result));
      match(output(result), /is a symlink/);
      ok(!existsSync(noticeTarget) && !existsSync(manifestTarget), `a ${mode} run created a dangling link's target`);
    }
    const root = join(holder, "pack");
    const rootTarget = join(holder, "absent");
    symlinkSync(rootTarget, root);
    for (const mode of ["--check", "write"]) {
      const result = spawnSync(process.execPath, [AUTHOR, ...(mode === "write" ? [] : [mode])], { env: { ...process.env, TKR_CONTENT_PACK_DIR: root }, encoding: "utf8" });
      ok(result.status !== 0, output(result));
      match(output(result), /is a symlink/);
      ok(!existsSync(rootTarget), `a ${mode} run created the dangling pack directory`);
    }
  } finally {
    cleanup(pack);
    cleanup(holder);
  }
});

test("verify-derive compares derived files to the approved pins", () => {
  const scratch = mkdtempSync(join(tmpdir(), "tkr-title-compare-"));
  try {
    const files = join(scratch, "files");
    const approved = (path) => join(PACK_DIRECTORY, "files", ...path.split("/"));
    for (const path of Object.keys(PINNED)) {
      const destination = join(files, ...path.split("/"));
      mkdirSync(dirname(destination), { recursive: true });
      copyFileSync(approved(path), destination);
    }
    deepEqual(compareDerived(files), []);
    for (const path of Object.keys(PINNED)) {
      const file = join(files, ...path.split("/"));
      const bytes = readFileSync(file);
      bytes[Math.floor(bytes.byteLength / 2)] ^= 0x01;
      writeFileSync(file, bytes);
      const problems = compareDerived(files);
      equal(problems.length, 1, problems.join("\n"));
      ok(problems[0].includes(path), problems[0]);
      copyFileSync(approved(path), file);
    }
  } finally {
    cleanup(scratch);
  }
});

test("verify-derive reports a failed derivation, exits non-zero and removes its scratch directory", () => {
  // An empty directory as the only PATH search entry, so the child cannot find FFmpeg on any host (CI images often ship
  // one in /usr/bin), and its working directory too, because Windows can search a child's current directory for the
  // executable. Its temporary directory is a private one, so the scratch check cannot race a shared tmpdir. Node runs by its
  // absolute path and no shell is used; the host environment is left alone.
  const isolated = mkdtempSync(join(tmpdir(), "tkr-title-isolated-"));
  const emptyPath = join(isolated, "empty-path");
  const scratchHome = join(isolated, "tmp");
  mkdirSync(emptyPath);
  mkdirSync(scratchHome);
  try {
    const env = { ...process.env };
    for (const key of Object.keys(env)) if (/^(path|tmpdir|temp|tmp)$/i.test(key)) delete env[key];
    env.PATH = emptyPath;
    env.TMPDIR = scratchHome;
    env.TEMP = scratchHome;
    env.TMP = scratchHome;
    const result = spawnSync(process.execPath, [VERIFY_DERIVE], { env, cwd: emptyPath, encoding: "utf8", shell: false });
    ok(result.status !== 0, output(result));
    match(output(result), /derive\.mjs failed/);
    deepEqual(readdirSync(scratchHome), [], "the scratch directory was removed");
  } finally {
    cleanup(isolated);
  }
});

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
