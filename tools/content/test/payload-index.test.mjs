// The deferred content payload index and its host copy (release-manifest.md#large-payloads-and-deferred-delivery).
import { test } from "node:test";
import { createHash } from "node:crypto";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { copyPayloads, payloadSourcePath, readPayloadIndex } from "../payloads.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const TITLE_MP4 = "basic-demo-title/Media/movies/basic-demo-classic.mp4";
const TITLE_SHA256 = "c6de4af1e787a54280c1a889f920ea527c27a2511d4651cb8571b295f606b1bd";

test("the committed payload index names the title MP4 and its committed bytes", () => {
  const index = readPayloadIndex(root);
  const entry = index.files.find((file) => file.asset === TITLE_MP4);
  if (entry === undefined) throw new Error("the title MP4 is not in the payload index");
  if (statSync(payloadSourcePath(root, entry)).size !== entry.bytes) throw new Error("the payload source is not the recorded size");
  if (createHash("sha256").update(readFileSync(payloadSourcePath(root, entry))).digest("hex") !== entry.sha256) throw new Error("the payload source is not the recorded bytes");
});

// Every visitor to the browser editor downloads these files once, so it works offline (#5072, ADR 0036). Raising this limit
// is deliberate: say in the pull request why the first visit should get bigger.
const PAYLOAD_LIMIT_BYTES = 15_000_000;

test("the deferred content stays within the first-visit download limit", () => {
  const total = readPayloadIndex(root).files.reduce((sum, file) => sum + file.bytes, 0);
  if (total > PAYLOAD_LIMIT_BYTES) throw new Error(`the deferred content is ${total} bytes; the limit is ${PAYLOAD_LIMIT_BYTES}`);
});

test("a host copy writes the exact payload and refuses a payload the index does not match", () => {
  const destination = mkdtempSync(join(tmpdir(), "tkr-payload-"));
  try {
    const copied = copyPayloads(root, destination, destination);
    if (!copied.includes(TITLE_MP4)) throw new Error("the title MP4 was not copied");
    const target = join(destination, ...TITLE_MP4.split("/"));
    if (!existsSync(target)) throw new Error("the copied asset is missing");
    if (statSync(target).size !== 14169457) throw new Error("the copied asset is the wrong size");
    if (createHash("sha256").update(readFileSync(target)).digest("hex") !== TITLE_SHA256) throw new Error("the copied asset is not the committed bytes");

    // A changed index stops the copy instead of shipping a payload that would fail installation.
    const broken = mkdtempSync(join(tmpdir(), "tkr-payload-broken-"));
    try {
      const pack = join(broken, "content", "test-group", "test-pack");
      mkdirSync(join(pack, "files", "Media"), { recursive: true });
      const bytes = Buffer.from("not the title");
      writeFileSync(join(pack, "files", "Media", "x.bin"), bytes);
      writeFileSync(join(pack, "pack.json"), JSON.stringify({ id: "test-pack" }));
      writeFileSync(join(broken, "content", "payload-index.json"), JSON.stringify({
        schema: "tkr.content-payload-index",
        schemaVersion: 1,
        release: "test",
        files: [{ pack: "test-pack", path: "Media/x.bin", asset: "test-pack/Media/x.bin", bytes: bytes.byteLength, sha256: "0".repeat(64) }],
      }));
      let refused = false;
      try {
        copyPayloads(broken, join(broken, "out"), join(broken, "out"));
      } catch (error) {
        refused = error instanceof Error && /does not match the SHA-256/.test(error.message);
      }
      if (!refused) throw new Error("a payload that does not match the index was not refused");
    } finally {
      rmSync(broken, { recursive: true, force: true });
    }
  } finally {
    rmSync(destination, { recursive: true, force: true });
  }
});

test("an index with an unsafe asset path is refused", () => {
  const root = mkdtempSync(join(tmpdir(), "tkr-payload-index-"));
  try {
    mkdirSync(join(root, "content"), { recursive: true });
    const files = [
      { pack: "p", path: "../escape.bin", asset: "p/../escape.bin", bytes: 1, sha256: "0".repeat(64) },
      { pack: "p", path: "Media/x.bin", asset: "other/x.bin", bytes: 1, sha256: "0".repeat(64) },
    ];
    for (const entry of files) {
      writeFileSync(join(root, "content", "payload-index.json"), JSON.stringify({ schema: "tkr.content-payload-index", schemaVersion: 1, release: "t", files: [entry] }));
      let refused = false;
      try {
        readPayloadIndex(root);
      } catch (error) {
        refused = error instanceof Error && /unsafe entry/.test(error.message);
      }
      if (!refused) throw new Error(`unsafe entry was accepted: ${JSON.stringify(entry)}`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a symlinked destination component is refused instead of followed", { skip: process.platform === "win32" ? "symlinks need privileges on Windows" : false }, () => {
  const destination = mkdtempSync(join(tmpdir(), "tkr-payload-link-"));
  const outside = mkdtempSync(join(tmpdir(), "tkr-payload-outside-"));
  try {
    symlinkSync(outside, join(destination, "basic-demo-title"), "dir");
    let refused = false;
    try {
      copyPayloads(root, destination, destination);
    } catch (error) {
      refused = error instanceof Error && /refusing symlinked payload path component/.test(error.message);
    }
    if (!refused) throw new Error("a symlinked payload destination was followed");
    if (existsSync(join(outside, "basic-demo-title"))) throw new Error("the payload was written outside the destination");
  } finally {
    rmSync(destination, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("a symlinked build root is refused instead of followed", { skip: process.platform === "win32" ? "symlinks need privileges on Windows" : false }, () => {
  const parent = mkdtempSync(join(tmpdir(), "tkr-payload-root-"));
  const outside = mkdtempSync(join(tmpdir(), "tkr-payload-root-outside-"));
  const linkRoot = join(parent, "dist");
  try {
    symlinkSync(outside, linkRoot, "dir");
    let refused = false;
    try {
      copyPayloads(root, join(linkRoot, "content"), linkRoot);
    } catch (error) {
      refused = error instanceof Error && /refusing symlinked build root/.test(error.message);
    }
    if (!refused) throw new Error("a symlinked build root was followed");
    if (existsSync(join(outside, "content", "basic-demo-title"))) throw new Error("the payload was written through the build root link");
  } finally {
    rmSync(parent, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("copyPayloads refuses a call without a build root", () => {
  let refused = false;
  try {
    copyPayloads(root, join(tmpdir(), "tkr-payload-no-root"));
  } catch (error) {
    refused = error instanceof Error && /needs the build root/.test(error.message);
  }
  if (!refused) throw new Error("a call without a build root was accepted");
});

test("an existing hard link at the target is replaced, not written through", { skip: process.platform === "win32" ? "hard links need privileges on Windows" : false }, () => {
  const destination = mkdtempSync(join(tmpdir(), "tkr-payload-hardlink-"));
  const outside = mkdtempSync(join(tmpdir(), "tkr-payload-hardlink-outside-"));
  const outsideFile = join(outside, "target.bin");
  try {
    writeFileSync(outsideFile, "outside");
    const target = join(destination, "basic-demo-title", "Media", "movies", "basic-demo-classic.mp4");
    mkdirSync(join(destination, "basic-demo-title", "Media", "movies"), { recursive: true });
    linkSync(outsideFile, target);
    const stale = join(destination, "basic-demo-title", "Media", "movies", "basic-demo-classic.mp4.tkr-temp-999-0");
    const orphan = join(destination, "old.bin.tkr-temp-999-0");
    writeFileSync(stale, "stale");
    writeFileSync(orphan, "orphan");
    copyPayloads(root, destination, destination);
    if (existsSync(stale)) throw new Error("a stale temporary payload was left behind");
    if (existsSync(orphan)) throw new Error("an orphan temporary payload was left behind");
    if (readFileSync(outsideFile, "utf8") !== "outside") throw new Error("the copy wrote through the hard link into the outside file");
    if (statSync(target).size !== 14169457) throw new Error("the target is not the copied payload");
    if (readdirSync(join(destination, "basic-demo-title", "Media", "movies")).some((name) => name.includes("tkr-temp"))) throw new Error("a temporary file was left behind");
  } finally {
    rmSync(destination, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("the temp sweep never deletes through a symlinked directory or destination", { skip: process.platform === "win32" ? "symlinks need privileges on Windows" : false }, () => {
  const parent = mkdtempSync(join(tmpdir(), "tkr-payload-sweep-"));
  const outside = mkdtempSync(join(tmpdir(), "tkr-payload-sweep-outside-"));
  try {
    // Destination itself is a link: refuse before deleting anything outside.
    const outsideTemp = join(outside, "x.tkr-temp-1");
    writeFileSync(outsideTemp, "outside");
    const linkedDestination = join(parent, "dest-link");
    symlinkSync(outside, linkedDestination, "dir");
    let refused = false;
    try {
      copyPayloads(root, linkedDestination, parent);
    } catch (error) {
      refused = error instanceof Error && /refusing symlinked/.test(error.message);
    }
    if (!refused) throw new Error("a symlinked destination was followed");
    if (!existsSync(outsideTemp)) throw new Error("the sweep deleted a temp outside the destination");

    // A symlinked subdirectory is not descended into.
    const destination = mkdtempSync(join(tmpdir(), "tkr-payload-sweep-dest-"));
    try {
      const outsideSubdirTemp = join(outside, "sub.tkr-temp-2");
      writeFileSync(outsideSubdirTemp, "outside-subdir");
      symlinkSync(outside, join(destination, "link"), "dir");
      copyPayloads(root, destination, destination);
      if (!existsSync(outsideSubdirTemp)) throw new Error("the sweep deleted a temp through a symlinked subdirectory");

      // A temporary link inside the destination is unlinked, and its target outside survives.
      const outsideTarget = join(outside, "target.bin");
      writeFileSync(outsideTarget, "target");
      const linkTemp = join(destination, "y.tkr-temp-3");
      symlinkSync(outsideTarget, linkTemp, "file");
      copyPayloads(root, destination, destination);
      if (existsSync(linkTemp)) throw new Error("a temporary link in the destination was not removed");
      if (readFileSync(outsideTarget, "utf8") !== "target") throw new Error("the sweep followed a temporary link");
    } finally {
      rmSync(destination, { recursive: true, force: true });
    }
  } finally {
    rmSync(parent, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("a child directory whose name starts with dots is not mistaken for a parent", () => {
  const build = mkdtempSync(join(tmpdir(), "tkr-payload-dots-"));
  const destination = join(build, "..cache");
  try {
    mkdirSync(destination);
    copyPayloads(root, destination, build);
    if (statSync(join(destination, "basic-demo-title", "Media", "movies", "basic-demo-classic.mp4")).size !== 14169457) throw new Error("the payload was not copied into the dotted child directory");
  } finally {
    rmSync(build, { recursive: true, force: true });
  }
});

test("a non-normalized destination is refused before the sweep can resolve it elsewhere", () => {
  const build = mkdtempSync(join(tmpdir(), "tkr-payload-normalize-"));
  const outside = mkdtempSync(join(tmpdir(), "tkr-payload-normalize-outside-"));
  try {
    mkdirSync(join(build, "link"));
    const outsideTemp = join(outside, "x.tkr-temp-1");
    writeFileSync(outsideTemp, "outside");
    const raw = `${build}/link/../..cache`;
    let refused = false;
    try {
      copyPayloads(root, raw, build);
    } catch (error) {
      refused = error instanceof Error && /needs a normalized destination/.test(error.message);
    }
    if (!refused) throw new Error("a non-normalized destination was accepted");
    if (!existsSync(outsideTemp)) throw new Error("the sweep deleted a temp outside the destination");
    if (existsSync(join(build, "..cache"))) throw new Error("a non-normalized destination was written");
  } finally {
    rmSync(build, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("clearing the payload root refuses a symlinked build root before deleting anything", { skip: process.platform === "win32" ? "symlinks need privileges on Windows" : false }, async () => {
  const parent = mkdtempSync(join(tmpdir(), "tkr-payload-clear-"));
  const outside = mkdtempSync(join(tmpdir(), "tkr-payload-clear-outside-"));
  const linkRoot = join(parent, "dist");
  try {
    mkdirSync(join(outside, "content"), { recursive: true });
    const keep = join(outside, "content", "keep.txt");
    writeFileSync(keep, "keep");
    symlinkSync(outside, linkRoot, "dir");
    let refused = false;
    try {
      copyPayloads(root, join(linkRoot, "content"), linkRoot, { clear: true });
    } catch (error) {
      refused = error instanceof Error && /refusing symlinked build root/.test(error.message);
    }
    if (!refused) throw new Error("clearing followed a symlinked build root");
    if (!existsSync(keep)) throw new Error("clearing deleted outside the build root");

    // The browser host wrapper delegates the same clear; load it by absolute URL because the test package may not
    // relatively import another tool package (G2.3).
    const { copyDeferredPayloads } = await import(new URL("../../browser/bundles.mjs", import.meta.url).href);
    refused = false;
    try {
      copyDeferredPayloads(root, join(linkRoot, "content"), linkRoot);
    } catch (error) {
      refused = error instanceof Error && /refusing symlinked build root/.test(error.message);
    }
    if (!refused) throw new Error("the browser host helper followed a symlinked build root");
    if (!existsSync(keep)) throw new Error("the browser host helper deleted outside the build root");
  } finally {
    rmSync(parent, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});
