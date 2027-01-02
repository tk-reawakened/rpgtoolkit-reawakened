// Story 33.2 (docs/design/basic-demo/release-manifest.md): the shared content installer. A pack's manifest is strict,
// every file has provenance, a selection resolves its dependencies and refuses collisions, bytes are verified before
// anything is written, and the Demo the editor ships is exactly the committed content tree.
import { test } from "node:test";
import { deepEqual, doesNotMatch, equal, match, ok, throws } from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BinaryReader, TILE_ANIMATION_MAGIC, decodeTexture, TILE_BITMAP_MAGIC, readAnimation, readBoard, readCharacter, readItem, readMainFile, readZip, utf8Decode, utf8Encode, writeAnimation, writeTileAnimation, writeTileBitmap } from "@tk-reawakened/core";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { ASSET_PACK_CONTRACT, ASSET_PACK_VERSION, readAssetPack, writeAssetPack, type Scene } from "@tk-reawakened/native-data";
import { lowerScenePackImages } from "../src/scene-pack-images.ts";
import { BUNDLED_PACKS } from "../src/bundled-content.generated.ts";
import { BUNDLED_PACKS as BUILT_PACKS } from "../dist/bundled-content.generated.js";
import { platformOk } from "@tk-reawakened/platform-services";
import {
  BUNDLED_CATALOG,
  BUNDLED_DEFERRED_PAYLOADS,
  STARTER_DEFINITIONS,
  contentContribution,
  createDocumentWorkspace,
  createNewProject,
  encodeScenePng,
  decodeBase64,
  describeContentInstall,
  packStarter,
  parsePackManifest,
  planContentInstall,
  previewContentContribution,
  animationClosureProblems,
  planNewProject,
  prepareGamePackage,
  validateNewProject,
  verifyContentInstall,
  type ContentCatalog,
  type ContentPack,
  type PackManifest,
  type StarterDefinition,
} from "../src/index.ts";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const opening = BUNDLED_CATALOG.packs.find((pack) => pack.manifest.id === "basic-demo-opening");
if (opening === undefined) throw new Error("the built editor must embed the opening pack");
const OPENING = opening;

function manifest(overrides: Record<string, unknown> = {}): string {
  // `start` names files, so a case that replaces `files` drops it unless it supplies its own.
  const base = JSON.parse(JSON.stringify(OPENING.manifest)) as Record<string, unknown>;
  if (overrides["files"] !== undefined && overrides["start"] === undefined) delete base["start"];
  return JSON.stringify({ ...base, ...overrides });
}

function pack(id: string, text: string, files: Record<string, Uint8Array>): ContentPack {
  const parsed = parsePackManifest(text);
  if (!parsed.ok) throw new Error(`${id}: ${parsed.problems.join(" ")}`);
  return { manifest: parsed.manifest, read: (path) => files[path] };
}

/** A small valid pack: one program file and its required notice. */
function small(id: string, dependency: { readonly id: string; readonly version: string } | null = null, file: { readonly path: string; readonly bytes: Uint8Array } = { path: "Prg/start.prg", bytes: utf8Encode("END\n") }): ContentPack {
  const notice = { path: `Notices/${id}.md`, bytes: utf8Encode(`# ${id}\n`) };
  const text = JSON.stringify({
    schema: "tkr.content-pack",
    schemaVersion: 1,
    id,
    version: "1.0.0",
    kind: "library",
    title: id,
    summary: `${id} pack`,
    dependsOn: dependency === null ? [] : [dependency],
    compatibility: { tileSize: null, actorCell: null, view: null, notes: "" },
    licences: [{ id: "mit", spdx: "MIT", statement: "MIT" }],
    sources: [{ id: "authored", method: "manual", tool: null, terms: null, inputs: [], modifications: "none", licence: "mit" }],
    files: [
      { path: notice.path, bytes: notice.bytes.byteLength, sha256: createHash("sha256").update(notice.bytes).digest("hex"), purpose: "notice", source: "authored" },
      { path: file.path, bytes: file.bytes.byteLength, sha256: createHash("sha256").update(file.bytes).digest("hex"), purpose: "a program", source: "authored" },
    ],
  });
  return pack(id, text, { [file.path]: file.bytes, [notice.path]: notice.bytes });
}

/** A small valid pack whose licence records its own rights as uncleared, to keep the wizard warning path covered. */
function unclearedPack(): ContentPack {
  const notice = { path: "Notices/uncleared.md", bytes: utf8Encode("# uncleared\n") };
  const text = JSON.stringify({
    schema: "tkr.content-pack", schemaVersion: 1, id: "uncleared", version: "1.0.0", kind: "library", title: "uncleared", summary: "uncleared pack",
    dependsOn: [], compatibility: { tileSize: null, actorCell: null, view: null, notes: "" },
    licences: [{ id: "unresolved-terms", spdx: "NOASSERTION", statement: "Rights are not cleared for this pack; not for release." }],
    sources: [{ id: "authored", method: "manual", tool: null, terms: null, inputs: [], modifications: "none", licence: "unresolved-terms" }],
    files: [{ path: notice.path, bytes: notice.bytes.byteLength, sha256: createHash("sha256").update(notice.bytes).digest("hex"), purpose: "notice", source: "authored" }],
  });
  return pack("uncleared", text, { [notice.path]: notice.bytes });
}

test("a manifest is strict: unknown fields, missing provenance, an unlisted starting file and bad paths are refused", () => {
  ok(parsePackManifest(manifest()).ok);
  const problems = (text: string): string => {
    const parsed = parsePackManifest(text);
    equal(parsed.ok, false);
    return parsed.ok ? "" : parsed.problems.join(" ");
  };
  match(problems(manifest({ extra: 1 })), /unknown field "extra"/);
  match(problems(manifest({ schemaVersion: 2 })), /schemaVersion must be 1/);
  match(problems(manifest({ id: "Bad Id" })), /id must be lower-case/);
  match(problems(manifest({ version: "1.0" })), /major\.minor\.patch/);
  match(problems(manifest({ kind: "game" })), /kind must be/);
  const files = JSON.parse(manifest()).files as Record<string, unknown>[];
  match(problems(manifest({ files: [{ ...files[0]!, source: "nobody" }] })), /source must name a source/);
  match(problems(manifest({ files: [{ ...files[0]!, path: "Main/game.gam" }] })), /does not begin with a reserved asset folder/);
  match(problems(manifest({ files: [{ ...files[0]!, path: "../Prg/x.prg" }] })), /"\.\." part/);
  match(problems(manifest({ files: [{ ...files[0]!, path: "prg/x.prg" }] })), /canonical spelling/);
  match(problems(manifest({ files: [{ ...files[0]!, sha256: "ABC" }] })), /64 lower-case hex/);
  match(problems(manifest({ files: [...files].reverse() })), /sorted by path/);
  match(problems(manifest({ sources: [] })), /sources must be a non-empty list/);
  match(problems(manifest({ start: { initBoard: "missing.brd" } })), /start\.initBoard "missing\.brd" is not a Boards file/);
  match(problems(manifest({ state: [{ key: "x", type: "number" }] })), /state\[0\] must be \{ key, type, meaning \}/);
  const noNotice = JSON.parse(manifest()) as { files: { path: string }[]; start?: unknown };
  noNotice.files = noNotice.files.filter((file) => !file.path.startsWith("Notices/"));
  delete noNotice.start;
  match(problems(JSON.stringify(noNotice)), /files must include the pack's distributable notice/);
  match(problems(manifest({ start: { ...JSON.parse(manifest()).start, startupPrg: "home-enter.spec.prg" } })), /start\.startupPrg cannot be a creator test/);
  // Membership uses the exporter's own resolution: a type-folder prefix is stripped once, never matched raw.
  {
    const prefixed = JSON.parse(manifest()) as { files: Record<string, unknown>[]; start: Record<string, unknown> };
    prefixed.start["startupPrg"] = "Prg/boot.prg";
    prefixed.files = prefixed.files.filter((file) => String(file["path"]) !== "Prg/home-enter.prg");
    prefixed.files.push({ path: "Prg/Prg/boot.prg", bytes: 0, sha256: "0".repeat(64), purpose: "nested alias", source: "authored" });
    prefixed.files.sort((a, b) => (String(a["path"]) < String(b["path"]) ? -1 : 1));
    match(problems(JSON.stringify(prefixed)), /start\.startupPrg "Prg\/boot\.prg" is not a Prg file/);
    prefixed.files.push({ path: "Prg/boot.prg", bytes: 0, sha256: "0".repeat(64), purpose: "real boot", source: "authored" });
    prefixed.files.sort((a, b) => (String(a["path"]) < String(b["path"]) ? -1 : 1));
    equal(problems(JSON.stringify(prefixed)).includes("start.startupPrg"), false, "the resolved file satisfies membership");
    // A reference the exporter would resolve literally (with ".") is refused here instead of copied and failing export.
    const editorOnly = JSON.parse(manifest()) as { files: Record<string, unknown>[]; start: Record<string, unknown> };
    editorOnly.start["initBoard"] = "home.tkrscn";
    const tilesAt = editorOnly.files.findIndex((file) => String(file["path"]).startsWith("Tiles/"));
    editorOnly.files.splice(tilesAt, 0, { path: "Boards/home.tkrscn", bytes: 0, sha256: "0".repeat(64), purpose: "editor scene", source: "authored" });
    match(problems(JSON.stringify(editorOnly)), /start\.initBoard "home\.tkrscn" is an editor-only file the exporter strips/);
    const dotted = JSON.parse(manifest()) as { start: Record<string, unknown> };
    dotted.start["initBoard"] = "./home.brd";
    match(problems(JSON.stringify(dotted)), /start\.initBoard "\.\/home\.brd" is not a Boards file/);
  }
  const scriptSpec = JSON.parse(manifest()) as { files: Record<string, unknown>[]; start: Record<string, unknown> };
  const beforeTiles = scriptSpec.files.findIndex((file) => String(file["path"]).startsWith("Tiles/"));
  scriptSpec.files.splice(beforeTiles, 0, { path: "Prg/script-spec/start.prg", bytes: 0, sha256: "0".repeat(64), purpose: "stripped helper", source: "authored" });
  for (const startupPrg of ["script-spec/start.prg", "./script-spec/start.prg", "Script-Spec/../script-spec/start.prg", "Prg/script-spec/start.prg"]) {
    scriptSpec.start["startupPrg"] = startupPrg;
    match(problems(JSON.stringify(scriptSpec)), /Prg\/script-spec file/, startupPrg);
  }
  match(problems("not json"), /not valid JSON/);
});

test("a selection resolves dependencies first, merges identical files, and refuses a collision or a second start", () => {
  const base = small("base");
  const same = small("same-file", { id: "base", version: "1.0.0" });
  const clash = small("clash", null, { path: "Prg/start.prg", bytes: utf8Encode("DIFFERENT\n") });
  const catalog: ContentCatalog = { release: "test", packs: [same, base, clash] };
  const planned = planContentInstall(catalog, ["same-file"]);
  ok(planned.ok, planned.ok ? "" : planned.problems.join(" "));
  if (!planned.ok) return;
  deepEqual(planned.plan.packs.map((pack) => pack.id), ["base", "same-file"], "the dependency is installed first");
  equal(planned.plan.files.find((file) => file.path === "Prg/start.prg")?.packs.length, 2, "one identical file is written once");
  ok(planned.plan.totalBytes > 4);

  const missing = planContentInstall(catalog, ["absent"]);
  ok(!missing.ok && /"absent" is not in this release/.test(missing.problems.join(" ")));
  const collided = planContentInstall(catalog, ["base", "clash"]);
  ok(!collided.ok && /both write Prg\/start\.prg with different contents/.test(collided.problems.join(" ")));
  const versioned = planContentInstall({ release: "test", packs: [base, small("needs-newer", { id: "base", version: "2.0.0" })] }, ["needs-newer"]);
  ok(!versioned.ok && /needs base 2\.0\.0, but this release has 1\.0\.0/.test(versioned.problems.join(" ")));
  const twoStarts = planContentInstall(BUNDLED_CATALOG, ["basic-demo-opening", "basic-demo-opening"]);
  ok(twoStarts.ok, "selecting one pack twice is the same pack");
});

test("the bytes that passed verification are the bytes written, even if a reader changes afterwards", async () => {
  const planned = planContentInstall(BUNDLED_CATALOG, ["basic-demo-opening"]);
  ok(planned.ok);
  if (!planned.ok) return;
  const target = "Chrs/rowan.tem";
  const original = planned.plan.files.find((file) => file.path === target)!.read()!;
  let reads = 0;
  const shifty = { ...planned.plan, files: planned.plan.files.map((file) => file.path === target ? { ...file, read: () => (reads++ === 0 ? original : new Uint8Array([9, 9, 9])) } : file) };
  const checked = await verifyContentInstall(shifty);
  ok(checked.ok);
  const written = contentContribution(shifty, checked.files).files.find((file) => file.path === target)!.bytes;
  deepEqual(Buffer.from(written), Buffer.from(original), "the verified read is what project creation receives");
  equal(reads, 1, "contribution never re-reads a file after verification");
});

test("a deferred file is verified through the host payload and never previewed", async () => {
  const big = { path: "Media/movies/clip.mp4", bytes: utf8Encode("payload-bytes") };
  const notice = { path: "Notices/deferred.md", bytes: utf8Encode("# deferred\n") };
  const entry = (file: { path: string; bytes: Uint8Array }) => ({ path: file.path, bytes: file.bytes.byteLength, sha256: createHash("sha256").update(file.bytes).digest("hex"), purpose: "a large title file", source: "authored" });
  const text = JSON.stringify({
    schema: "tkr.content-pack", schemaVersion: 1, id: "deferred", version: "1.0.0", kind: "library", title: "deferred", summary: "deferred pack",
    dependsOn: [], compatibility: { tileSize: null, actorCell: null, view: null, notes: "" },
    licences: [{ id: "mit", spdx: "MIT", statement: "MIT" }],
    sources: [{ id: "authored", method: "manual", tool: null, terms: null, inputs: [], modifications: "none", licence: "mit" }],
    files: [entry(big), entry(notice)],
  });
  const parsed = parsePackManifest(text);
  if (!parsed.ok) throw new Error(parsed.problems.join(" "));
  const make = (readDeferred: (path: string) => Promise<Uint8Array | undefined>): ContentPack => ({
    manifest: parsed.manifest,
    read: (path) => (path === notice.path ? notice.bytes : undefined),
    deferred: new Set([big.path]),
    readDeferred,
  });
  let payloadReads = 0;
  const catalog: ContentCatalog = { release: "test", packs: [make(async (path) => { payloadReads += 1; return path === big.path ? big.bytes : undefined; })] };
  const planned = planContentInstall(catalog, ["deferred"]);
  ok(planned.ok, planned.ok ? "" : planned.problems.join(" "));
  if (!planned.ok) return;
  const file = planned.plan.files.find((candidate) => candidate.path === big.path);
  ok(file !== undefined);
  equal(file.deferred, true, "the plan marks the large file deferred");
  equal(file.read(), undefined, "its bytes are not in the startup bundle");
  throws(() => previewContentContribution(planned.plan), /deferred content payload; verify the install/, "an unverified preview never hands out payload bytes");

  const checked = await verifyContentInstall(planned.plan);
  ok(checked.ok, checked.ok ? "" : checked.message);
  deepEqual(Buffer.from(checked.files.get(big.path)!), Buffer.from(big.bytes), "the verified payload bytes are the supplied bytes");
  equal(payloadReads, 1, "verification reads the payload once");
  deepEqual(Buffer.from(contentContribution(planned.plan, checked.files).files.find((candidate) => candidate.path === big.path)!.bytes), Buffer.from(big.bytes));

  const missing = await verifyContentInstall({ ...planned.plan, files: planned.plan.files.map((candidate) => (candidate.path === big.path ? { ...candidate, readDeferred: async () => undefined } : candidate)) });
  ok(!missing.ok);
  match(missing.ok ? "" : missing.message, /Media\/movies\/clip\.mp4 \(from deferred\) is missing from the content payload/);
  const short = await verifyContentInstall({ ...planned.plan, files: planned.plan.files.map((candidate) => (candidate.path === big.path ? { ...candidate, readDeferred: async () => utf8Encode("x") } : candidate)) });
  ok(!short.ok);
  match(short.ok ? "" : short.message, /clip\.mp4 is 1 bytes but its pack records/);
  const forged = await verifyContentInstall({ ...planned.plan, files: planned.plan.files.map((candidate) => (candidate.path === big.path ? { ...candidate, readDeferred: async () => utf8Encode("payload-bytez") } : candidate)) });
  ok(!forged.ok);
  match(forged.ok ? "" : forged.message, /does not match the SHA-256 its pack records/);
});

test("an item whose dependency has a deferred file is unavailable without a payload reader", () => {
  const payload = utf8Encode("dependency payload");
  const notice = utf8Encode("# deferred dependency\n");
  const parsed = parsePackManifest(JSON.stringify({
    schema: "tkr.content-pack", schemaVersion: 1, id: "deferred-dependency", version: "1.0.0", kind: "library", title: "Deferred", summary: "Deferred.",
    dependsOn: [], compatibility: { tileSize: null, actorCell: null, view: null, notes: "" },
    licences: [{ id: "mit", spdx: "MIT", statement: "MIT" }],
    sources: [{ id: "authored", method: "manual", tool: null, terms: null, inputs: [], modifications: "none", licence: "mit" }],
    files: [
      { path: "Media/movies/dep.mp4", bytes: payload.byteLength, sha256: createHash("sha256").update(payload).digest("hex"), purpose: "dependency payload", source: "authored" },
      { path: "Notices/deferred-dependency.md", bytes: notice.byteLength, sha256: createHash("sha256").update(notice).digest("hex"), purpose: "notice", source: "authored" },
    ],
  }));
  if (!parsed.ok) throw new Error(parsed.problems.join(" "));
  const dependency: ContentPack = { manifest: parsed.manifest, read: (path) => (path === "Notices/deferred-dependency.md" ? notice : undefined), deferred: new Set(["Media/movies/dep.mp4"]) };
  const theme = fixturePack("theme-on-deferred", "theme", [{ path: "Notices/theme-on-deferred.md", bytes: utf8Encode("# theme\n"), purpose: "notice" }], [{ id: "deferred-dependency", version: "1.0.0" }]);
  const without = packStarter({ release: "test", packs: [dependency, theme] }, "theme-on-deferred", { id: "theme-on-deferred", excludes: [] });
  match(without.unavailable ?? "", /ships as a content payload that this host does not provide/);
  const withReader = packStarter({ release: "test", packs: [{ ...dependency, readDeferred: async () => payload }, theme] }, "theme-on-deferred", { id: "theme-on-deferred", excludes: [] });
  equal(withReader.unavailable, null, "a reader on the dependency makes the theme available");
});

test("planning a Demo project is a pure preview even before any verification ran", () => {
  // A fresh process must be able to plan BASIC DEMO: verification is an installation step, not a planning precondition.
  const planned = planNewProject({ gameName: "Demo", mainFile: "Demo.gam", starters: ["basic-demo"] });
  ok(planned.ok, planned.ok ? "" : planned.problems.map((problem) => problem.message).join(" "));
  if (planned.ok) equal(planned.plan.files.at(-1)?.role, "main");
});

test("bytes are verified before anything is written; a tampered file writes no project file", async () => {
  const plan = planContentInstall(BUNDLED_CATALOG, ["basic-demo-opening"]);
  ok(plan.ok);
  if (!plan.ok) return;
  const whole = await verifyContentInstall(plan.plan);
  ok(whole.ok, whole.ok ? "" : whole.message);
  const guest = plan.plan.files.find((file) => file.path === "Chrs/rowan.tem");
  ok(guest !== undefined);
  const tampered = { ...plan.plan, files: plan.plan.files.map((file) => (file.path === "Chrs/rowan.tem" ? { ...file, read: () => new Uint8Array([1, 2, 3]) } : file)) };
  const broken = await verifyContentInstall(tampered);
  ok(!broken.ok);
  match(broken.ok ? "" : broken.message, /Chrs\/rowan\.tem is 3 bytes but its pack records/);

  const starter: StarterDefinition = { ...packStarter(BUNDLED_CATALOG, "basic-demo-opening", { id: "tampered", excludes: [] }), verify: async () => "pretend the bundle changed" };
  const clip = OPENING.read("Misc/characters/hero/walk-east.anm");
  const east1 = OPENING.read("Bitmap/characters/hero/east-01.png");
  const east2 = OPENING.read("Bitmap/characters/hero/east-02.png");
  const east3 = OPENING.read("Bitmap/characters/hero/east-03.png");
  const east4 = OPENING.read("Bitmap/characters/hero/east-04.png");
  if (clip === undefined || east1 === undefined || east2 === undefined || east3 === undefined || east4 === undefined) throw new Error("the opening pack must carry the hero walk clip");
  const animations = fixturePack("anim-library", "library", [
    { path: "Misc/characters/hero/walk-east.anm", bytes: clip, purpose: "real hero walk clip" },
    { path: "Bitmap/characters/hero/east-01.png", bytes: east1, purpose: "frame one" },
    { path: "Bitmap/characters/hero/east-02.png", bytes: east2, purpose: "frame two" },
    { path: "Bitmap/characters/hero/east-03.png", bytes: east3, purpose: "frame three" },
    { path: "Bitmap/characters/hero/east-04.png", bytes: east4, purpose: "frame four" },
    { path: "Notices/anim-library.md", bytes: utf8Encode("# anim-library\n"), purpose: "notice" },
  ]);
  const animationTheme = fixturePack("anim-theme", "theme", [
    { path: "Bitmap/theme/anim.png", bytes: utf8Encode("anim theme"), purpose: "theme asset" },
    { path: "Notices/anim-theme.md", bytes: utf8Encode("# anim-theme\n"), purpose: "notice" },
  ], [{ id: "anim-library", version: "1.0.0" }], { "anim-library": ["Misc/characters/hero/walk-east.anm", "Bitmap/characters/hero/east-01.png"] });
  let animationReads = 0;
  const countedAnimations = { ...animations, read: (path: string) => { animationReads += 1; return animations.read(path); } };
  const missingFrame = planContentInstall({ release: "anim-test", packs: [countedAnimations, animationTheme] }, ["anim-theme"]);
  ok(missingFrame.ok, missingFrame.ok ? "" : missingFrame.problems.join(" "));
  equal(animationReads, 0, "planning is metadata-only and reads no animation bytes");
  if (missingFrame.ok) {
    const missingCheck = await verifyContentInstall(missingFrame.plan);
    ok(!missingCheck.ok);
    if (!missingCheck.ok) match(missingCheck.message, /characters\/hero\/east-02\.png/);
  }
  const completeTheme = fixturePack("anim-complete", "theme", [
    { path: "Bitmap/theme/complete.png", bytes: utf8Encode("complete theme"), purpose: "theme asset" },
    { path: "Notices/anim-complete.md", bytes: utf8Encode("# anim-complete\n"), purpose: "notice" },
  ], [{ id: "anim-library", version: "1.0.0" }], { "anim-library": ["Misc/characters/hero/walk-east.anm", "Bitmap/characters/hero/east-01.png", "Bitmap/characters/hero/east-02.png", "Bitmap/characters/hero/east-03.png", "Bitmap/characters/hero/east-04.png"] });
  const completeAnimation = planContentInstall({ release: "anim-test", packs: [animations, completeTheme] }, ["anim-complete"]);
  ok(completeAnimation.ok, completeAnimation.ok ? "" : completeAnimation.problems.join(" "));
  if (completeAnimation.ok) {
    const completeCheck = await verifyContentInstall(completeAnimation.plan);
    ok(completeCheck.ok, completeCheck.ok ? "" : completeCheck.message);
  }

  const wrongFolder = fixturePack("wrong-library", "library", [
    { path: "Misc/characters/hero/walk-east.anm", bytes: clip, purpose: "real hero walk clip" },
    { path: "Bitmap/other/characters/hero/east-01.png", bytes: east1, purpose: "wrong-folder frame" },
    { path: "Bitmap/other/characters/hero/east-02.png", bytes: east2, purpose: "wrong-folder frame" },
    { path: "Bitmap/other/characters/hero/east-03.png", bytes: east3, purpose: "wrong-folder frame" },
    { path: "Bitmap/other/characters/hero/east-04.png", bytes: east4, purpose: "wrong-folder frame" },
    { path: "Notices/wrong-library.md", bytes: utf8Encode("# wrong-library\n"), purpose: "notice" },
  ]);
  const wrongTheme = fixturePack("wrong-theme", "theme", [
    { path: "Bitmap/theme/wrong.png", bytes: utf8Encode("wrong theme"), purpose: "theme asset" },
    { path: "Notices/wrong-theme.md", bytes: utf8Encode("# wrong-theme\n"), purpose: "notice" },
  ], [{ id: "wrong-library", version: "1.0.0" }], { "wrong-library": ["Misc/characters/hero/walk-east.anm", "Bitmap/other/characters/hero/east-01.png", "Bitmap/other/characters/hero/east-02.png", "Bitmap/other/characters/hero/east-03.png", "Bitmap/other/characters/hero/east-04.png"] });
  const wrongFolderPlan = planContentInstall({ release: "wrong-test", packs: [wrongFolder, wrongTheme] }, ["wrong-theme"]);
  ok(wrongFolderPlan.ok, wrongFolderPlan.ok ? "" : wrongFolderPlan.problems.join(" "));
  if (wrongFolderPlan.ok) {
    const wrongCheck = await verifyContentInstall(wrongFolderPlan.plan);
    ok(!wrongCheck.ok, "a wrong-folder basename match is not accepted");
    if (!wrongCheck.ok) match(wrongCheck.message, /characters\/hero\/east-0[12]\.png/);
  }

  const clipModel = readAnimation(new BinaryReader(clip, "walk-east.anm"));
  if (!clipModel.ok) throw new Error(clipModel.error.message);
  const tileClip = writeAnimation({ ...clipModel.value, frames: clipModel.value.frames.map((frame) => ({ ...frame, image: "hero.tst1" })) });
  if (!tileClip.ok) throw new Error(tileClip.error.message);
  const tileLibrary = fixturePack("tile-library", "library", [
    { path: "Misc/characters/hero/tile.anm", bytes: tileClip.value, purpose: "real tile animation" },
    { path: "Notices/tile-library.md", bytes: utf8Encode("# tile-library\n"), purpose: "notice" },
  ]);
  const tileTheme = fixturePack("tile-theme", "theme", [
    { path: "Bitmap/theme/tile.png", bytes: utf8Encode("tile theme"), purpose: "theme asset" },
    { path: "Notices/tile-theme.md", bytes: utf8Encode("# tile-theme\n"), purpose: "notice" },
  ], [{ id: "tile-library", version: "1.0.0" }], { "tile-library": ["Misc/characters/hero/tile.anm"] });
  const tilePlan = planContentInstall({ release: "tile-test", packs: [tileLibrary, tileTheme] }, ["tile-theme"]);
  ok(tilePlan.ok, tilePlan.ok ? "" : tilePlan.problems.join(" "));
  if (tilePlan.ok) {
    const tileCheck = await verifyContentInstall(tilePlan.plan);
    ok(!tileCheck.ok, "an indexed tile reference needs its tileset");
    if (!tileCheck.ok) match(tileCheck.message, /hero\.tst/);
  }

  const emptyClip = writeAnimation({ ...clipModel.value, frames: clipModel.value.frames.map((frame) => ({ ...frame, image: "" })) });
  if (!emptyClip.ok) throw new Error(emptyClip.error.message);
  const emptyLibrary = fixturePack("empty-clip", "library", [
    { path: "Misc/characters/hero/empty.anm", bytes: emptyClip.value, purpose: "all-empty animation" },
    { path: "Notices/empty-clip.md", bytes: utf8Encode("# empty-clip\n"), purpose: "notice" },
  ]);
  const emptyTheme = fixturePack("empty-clip-theme", "theme", [
    { path: "Bitmap/theme/empty.png", bytes: utf8Encode("empty theme"), purpose: "theme asset" },
    { path: "Notices/empty-clip-theme.md", bytes: utf8Encode("# empty-clip-theme\n"), purpose: "notice" },
  ], [{ id: "empty-clip", version: "1.0.0" }], { "empty-clip": ["Misc/characters/hero/empty.anm"] });
  const emptyPlan = planContentInstall({ release: "empty-test", packs: [emptyLibrary, emptyTheme] }, ["empty-clip-theme"]);
  ok(emptyPlan.ok, emptyPlan.ok ? "" : emptyPlan.problems.join(" "));
  if (emptyPlan.ok) {
    const emptyCheck = await verifyContentInstall(emptyPlan.plan);
    ok(!emptyCheck.ok, "a clip with only empty slots cannot play");
    if (!emptyCheck.ok) match(emptyCheck.message, /no playable frames/);
  }

  const bitmap = writeTileBitmap({
    magic: TILE_BITMAP_MAGIC,
    major: 3,
    minor: 0,
    width: 1,
    height: 1,
    cells: [{ tile: "hero.tst1", r: 0, g: 0, b: 0 }, { tile: "", r: 0, g: 0, b: 0 }, { tile: "", r: 0, g: 0, b: 0 }, { tile: "", r: 0, g: 0, b: 0 }],
    residue: new Uint8Array(),
  });
  if (!bitmap.ok) throw new Error(bitmap.error.message);
  const bitmapClip = writeAnimation({ ...clipModel.value, frames: clipModel.value.frames.map((frame) => ({ ...frame, image: "Bitmap/walk.tbm" })) });
  if (!bitmapClip.ok) throw new Error(bitmapClip.error.message);
  const bitmapLibrary = fixturePack("bitmap-library", "library", [
    { path: "Misc/characters/hero/bitmap.anm", bytes: bitmapClip.value, purpose: "animation drawing a tile bitmap" },
    { path: "Bitmap/walk.tbm", bytes: bitmap.value, purpose: "tile bitmap" },
    { path: "Notices/bitmap-library.md", bytes: utf8Encode("# bitmap-library\n"), purpose: "notice" },
  ]);
  const bitmapTheme = fixturePack("bitmap-theme", "theme", [
    { path: "Bitmap/theme/bitmap.png", bytes: utf8Encode("bitmap theme"), purpose: "theme asset" },
    { path: "Notices/bitmap-theme.md", bytes: utf8Encode("# bitmap-theme\n"), purpose: "notice" },
  ], [{ id: "bitmap-library", version: "1.0.0" }], { "bitmap-library": ["Misc/characters/hero/bitmap.anm", "Bitmap/walk.tbm"] });
  const bitmapPlan = planContentInstall({ release: "bitmap-test", packs: [bitmapLibrary, bitmapTheme] }, ["bitmap-theme"]);
  ok(bitmapPlan.ok, bitmapPlan.ok ? "" : bitmapPlan.problems.join(" "));
  if (bitmapPlan.ok) {
    const bitmapCheck = await verifyContentInstall(bitmapPlan.plan);
    ok(!bitmapCheck.ok, "a tile bitmap needs the tileset its visible cell draws");
    if (!bitmapCheck.ok) match(bitmapCheck.message, /hero\.tst/);
  }

  const tileAnimation = writeTileAnimation({ magic: TILE_ANIMATION_MAGIC, major: 2, minor: 0, speed: 10, frameCount: 1, frames: ["hero.tst1"], residue: new Uint8Array() });
  if (!tileAnimation.ok) throw new Error(tileAnimation.error.message);
  const animatedBitmap = writeTileBitmap({
    magic: TILE_BITMAP_MAGIC, major: 3, minor: 0, width: 1, height: 1,
    cells: [{ tile: "walk-anim.tan", r: 0, g: 0, b: 0 }, { tile: "", r: 0, g: 0, b: 0 }, { tile: "", r: 0, g: 0, b: 0 }, { tile: "", r: 0, g: 0, b: 0 }], residue: new Uint8Array(),
  });
  if (!animatedBitmap.ok) throw new Error(animatedBitmap.error.message);
  const animatedClip = writeAnimation({ ...clipModel.value, frames: clipModel.value.frames.map((frame) => ({ ...frame, image: "Bitmap/anim-walk.tbm" })) });
  if (!animatedClip.ok) throw new Error(animatedClip.error.message);
  const animatedLibrary = fixturePack("animated-library", "library", [
    { path: "Misc/characters/hero/animated.anm", bytes: animatedClip.value, purpose: "animation drawing an animated tile bitmap" },
    { path: "Bitmap/anim-walk.tbm", bytes: animatedBitmap.value, purpose: "tile bitmap with animated cell" },
    { path: "Tiles/walk-anim.tan", bytes: tileAnimation.value, purpose: "animated tile" },
    { path: "Notices/animated-library.md", bytes: utf8Encode("# animated-library\n"), purpose: "notice" },
  ]);
  const animatedTheme = fixturePack("animated-theme", "theme", [
    { path: "Bitmap/theme/animated.png", bytes: utf8Encode("animated theme"), purpose: "theme asset" },
    { path: "Notices/animated-theme.md", bytes: utf8Encode("# animated-theme\n"), purpose: "notice" },
  ], [{ id: "animated-library", version: "1.0.0" }], { "animated-library": ["Misc/characters/hero/animated.anm", "Bitmap/anim-walk.tbm", "Tiles/walk-anim.tan"] });
  const animatedPlan = planContentInstall({ release: "animated-test", packs: [animatedLibrary, animatedTheme] }, ["animated-theme"]);
  ok(animatedPlan.ok, animatedPlan.ok ? "" : animatedPlan.problems.join(" "));
  if (animatedPlan.ok) {
    const animatedCheck = await verifyContentInstall(animatedPlan.plan);
    ok(!animatedCheck.ok, "an animated tile cell needs its first-frame tileset");
    if (!animatedCheck.ok) match(animatedCheck.message, /animated first frame|hero\.tst/);
  }

  const bridge = fixturePack("bridge", "library", [
    { path: "Bitmap/bridge.png", bytes: utf8Encode("bridge"), purpose: "bridge asset" },
    { path: "Notices/bridge.md", bytes: utf8Encode("# bridge\n"), purpose: "notice" },
  ], [{ id: OPENING.manifest.id, version: OPENING.manifest.version }]);
  const reachTheme = fixturePack("reach-theme", "theme", [
    { path: "Bitmap/theme/reach.png", bytes: utf8Encode("reach theme"), purpose: "theme asset" },
    { path: "Notices/reach-theme.md", bytes: utf8Encode("# reach-theme\n"), purpose: "notice" },
  ], [{ id: "bridge", version: "1.0.0" }], { bridge: ["Bitmap/bridge.png"] });
  const reachesDemo = planContentInstall({ release: "reach-test", packs: [OPENING, bridge, reachTheme] }, ["reach-theme"]);
  ok(!reachesDemo.ok);
  if (!reachesDemo.ok) match(reachesDemo.problems.join(" "), /reaches basic-demo-opening \(demo\)/);
  const explicitDemo = planContentInstall({ release: "reach-test", packs: [OPENING, bridge, reachTheme] }, ["reach-theme", OPENING.manifest.id]);
  ok(explicitDemo.ok, explicitDemo.ok ? "" : explicitDemo.problems.join(" "));

  const paddingBitmap = writeTileBitmap({
    magic: TILE_BITMAP_MAGIC, major: 3, minor: 0, width: 1, height: 1,
    cells: [{ tile: "", r: 0, g: 0, b: 0 }, { tile: "ghost.tst9", r: 0, g: 0, b: 0 }, { tile: "", r: 0, g: 0, b: 0 }, { tile: "", r: 0, g: 0, b: 0 }], residue: new Uint8Array(),
  });
  if (!paddingBitmap.ok) throw new Error(paddingBitmap.error.message);
  const paddingClip = writeAnimation({ ...clipModel.value, frames: clipModel.value.frames.map((frame) => ({ ...frame, image: "Bitmap/pad.tbm" })) });
  if (!paddingClip.ok) throw new Error(paddingClip.error.message);
  const paddingLibrary = fixturePack("padding-library", "library", [
    { path: "Misc/characters/hero/padding.anm", bytes: paddingClip.value, purpose: "animation drawing a padded tile bitmap" },
    { path: "Bitmap/pad.tbm", bytes: paddingBitmap.value, purpose: "tile bitmap with invalid padding" },
    { path: "Notices/padding-library.md", bytes: utf8Encode("# padding-library\n"), purpose: "notice" },
  ]);
  const paddingTheme = fixturePack("padding-theme", "theme", [
    { path: "Bitmap/theme/padding.png", bytes: utf8Encode("padding theme"), purpose: "theme asset" },
    { path: "Notices/padding-theme.md", bytes: utf8Encode("# padding-theme\n"), purpose: "notice" },
  ], [{ id: "padding-library", version: "1.0.0" }], { "padding-library": ["Misc/characters/hero/padding.anm", "Bitmap/pad.tbm"] });
  const paddingPlan = planContentInstall({ release: "padding-test", packs: [paddingLibrary, paddingTheme] }, ["padding-theme"]);
  ok(paddingPlan.ok, paddingPlan.ok ? "" : paddingPlan.problems.join(" "));
  if (paddingPlan.ok) {
    const paddingCheck = await verifyContentInstall(paddingPlan.plan);
    ok(paddingCheck.ok, paddingCheck.ok ? "" : "padding cells are ignored by playback");
  }

  const standaloneTheme = fixturePack("standalone-theme", "theme", [
    { path: "Bitmap/theme/standalone.png", bytes: utf8Encode("standalone theme"), purpose: "theme asset" },
    { path: "Notices/standalone-theme.md", bytes: utf8Encode("# standalone-theme\n"), purpose: "notice" },
  ], [{ id: "bitmap-library", version: "1.0.0" }], { "bitmap-library": ["Bitmap/walk.tbm"] });
  const standalonePlan = planContentInstall({ release: "standalone-test", packs: [bitmapLibrary, standaloneTheme] }, ["standalone-theme"]);
  ok(standalonePlan.ok, standalonePlan.ok ? "" : standalonePlan.problems.join(" "));
  if (standalonePlan.ok) {
    const standaloneCheck = await verifyContentInstall(standalonePlan.plan);
    ok(!standaloneCheck.ok, "a standalone selected tile bitmap is checked without an animation");
    if (!standaloneCheck.ok) match(standaloneCheck.message, /hero\.tst/);
  }

  const themeB = fixturePack("theme-b", "theme", [
    { path: "Bitmap/theme/b.png", bytes: utf8Encode("theme b"), purpose: "theme asset" },
    { path: "Notices/theme-b.md", bytes: utf8Encode("# theme-b\n"), purpose: "notice" },
  ]);
  const themeA = fixturePack("theme-a", "theme", [
    { path: "Bitmap/theme/a.png", bytes: utf8Encode("theme a"), purpose: "theme asset" },
    { path: "Notices/theme-a.md", bytes: utf8Encode("# theme-a\n"), purpose: "notice" },
  ], [{ id: "theme-b", version: "1.0.0" }], {});
  const twoThemes = planContentInstall({ release: "two-theme-test", packs: [themeB, themeA] }, ["theme-a", "theme-b"]);
  ok(!twoThemes.ok);
  if (!twoThemes.ok) match(twoThemes.problems.join(" "), /reaches theme-b \(theme\)/);

  const demoTheme = fixturePack("demo-theme", "theme", [
    { path: "Bitmap/theme/demo.png", bytes: utf8Encode("demo theme"), purpose: "theme asset" },
    { path: "Notices/demo-theme.md", bytes: utf8Encode("# demo-theme\n"), purpose: "notice" },
  ], [{ id: OPENING.manifest.id, version: OPENING.manifest.version }], { [OPENING.manifest.id]: ["Prg/start.prg"] });
  const demoRefused = planContentInstall({ release: "demo-test", packs: [OPENING, demoTheme] }, ["demo-theme"]);
  ok(!demoRefused.ok);
  if (!demoRefused.ok) match(demoRefused.problems.join(" "), /only on library packs/);

  const host = createMemoryPlatformServices({ files: {} });
  const refused = await createNewProject(host.fs, { gameName: "Demo", mainFile: "Demo.gam", starters: ["tampered"] }, [starter]);
  ok(!refused.ok && refused.reason === "failed");
  if (!refused.ok && refused.reason === "failed") {
    match(refused.message, /content failed verification: pretend the bundle changed\. Nothing was written/);
    deepEqual(refused.written, []);
  }
  deepEqual(host.bytesOf("Main/Demo.gam"), undefined, "no main file points at an unverified project");
});

test("the editor ships exactly the committed content: every embedded file is its committed bytes", () => {
  const directory = join(repoRoot, "content", "basic-demo", "opening");
  const onDisk = readdirSync(join(directory, "files"), { recursive: true, encoding: "utf8" }).map((entry) => entry.split("\\").join("/")).filter((entry) => statSync(join(directory, "files", entry)).isFile()).sort();
  deepEqual([...onDisk], OPENING.manifest.files.map((file) => file.path), "the committed files and the manifest list agree");
  for (const file of OPENING.manifest.files) {
    const bytes = OPENING.read(file.path);
    ok(bytes !== undefined, file.path);
    deepEqual(Buffer.from(bytes ?? new Uint8Array()), readFileSync(join(directory, "files", file.path)), `${file.path} is the committed file`);
  }
  const catalog = JSON.parse(readFileSync(join(repoRoot, "content", "catalog.json"), "utf8")) as { release: string; packs: { id: string; version: string; manifestSha256: string }[] };
  deepEqual(catalog.packs.map((entry) => entry.id), BUNDLED_CATALOG.packs.map((pack) => pack.manifest.id));
  const contentRoot = join(repoRoot, "content");
  const manifests = readdirSync(contentRoot, { withFileTypes: true })
    .filter((group) => group.isDirectory())
    .flatMap((group) => readdirSync(join(contentRoot, group.name), { withFileTypes: true })
      .filter((pack) => pack.isDirectory())
      .map((pack) => join(group.name, pack.name, "pack.json"))
      .filter((path) => existsSync(join(contentRoot, path))));
  const byId = new Map(manifests.map((path) => {
    const text = readFileSync(join(contentRoot, path), "utf8");
    const parsed = parsePackManifest(text);
    if (!parsed.ok) throw new Error(`${path}: ${parsed.problems.join(" ")}`);
    return [parsed.manifest.id, text] as const;
  }));
  equal(byId.size, catalog.packs.length);
  for (const [index, entry] of catalog.packs.entries()) {
    const text = byId.get(entry.id);
    ok(text !== undefined, entry.id);
    equal(BUNDLED_PACKS[index]?.manifest, text, `${entry.id} embedded manifest`);
    equal(BUILT_PACKS[index]?.manifest, text, `${entry.id} compiled manifest`);
    equal(entry.manifestSha256, createHash("sha256").update(text).digest("hex"), `${entry.id} catalog hash`);
    equal(BUNDLED_CATALOG.packs[index]?.manifest.version, entry.version, `${entry.id} catalog version`);
  }
  equal(BUNDLED_CATALOG.release, catalog.release);
  ok(utf8Decode(OPENING.read(`Notices/${OPENING.manifest.id}.md`) ?? new Uint8Array()).includes("Permission is hereby granted"), "the notice carries the full MIT text");
  deepEqual(Buffer.from(decodeBase64("aGVsbG8gd29ybGQ=")), Buffer.from("hello world"));
  deepEqual(Buffer.from(decodeBase64("")), Buffer.from(""));

  // The title's MP4 is released but not embedded: the module carries its index entry, not its bytes.
  const title = BUNDLED_CATALOG.packs.find((pack) => pack.manifest.id === "basic-demo-title");
  ok(title !== undefined, "the title pack is in the release catalog");
  if (title === undefined) return;
  const video = title.manifest.files.find((file) => file.path === "Media/movies/basic-demo-classic.mp4");
  ok(video !== undefined);
  equal(title.read(video.path), undefined, "the MP4 is not in the startup bundle");
  equal(title.deferred?.has(video.path), true, "the MP4 is marked deferred");
  const entry = BUNDLED_DEFERRED_PAYLOADS.find((candidate) => candidate.pack === title.manifest.id && candidate.path === video.path);
  ok(entry !== undefined, "the payload index names the file");
  equal(entry?.bytes, video.bytes);
  equal(entry?.sha256, video.sha256);
  equal(entry?.asset, `${title.manifest.id}/${video.path}`);
  const onDiskVideo = join(repoRoot, "content", "basic-demo", "title", "files", video.path);
  equal(createHash("sha256").update(readFileSync(onDiskVideo)).digest("hex"), video.sha256, "the host asset source is the pack's committed bytes");
});

test("the Demo item is exclusive with the plain items it replaces, and the wizard says what it writes", () => {
  const demo = STARTER_DEFINITIONS.find((definition) => definition.id === "basic-demo");
  ok(demo !== undefined && demo.unavailable === null);
  if (demo === undefined) return;
  deepEqual([...(demo.excludes ?? [])], ["start-program", "start-board", "start-character"]);
  match(demo.writes, new RegExp(`^${OPENING.manifest.files.length} files \\((?:\\d+ KB|[\\d.]+ MB)\\) in Bitmap`));
  match(demo.writes, /first board home\.brd, first character rowan\.tem, no start-up program, game-over program game-over\.prg, the built-in menu and battle, packages stock_battle, stock_menu, game_menu, random battles disabled/);
  match(demo.provenance, /CC0-1\.0 and MIT/);
  match(demo.provenance, /Some source terms were not recorded/);
  doesNotMatch(demo.provenance, /placeholder|not for release/i);
  equal(validateNewProject({ gameName: "Demo", mainFile: "Demo.gam", starters: ["basic-demo", "start-board"] }).length, 1);
  match(validateNewProject({ gameName: "Demo", mainFile: "Demo.gam", starters: ["basic-demo", "start-board"] })[0]!.message, /cannot be chosen together with Empty start board/);
  equal(validateNewProject({ gameName: "Demo", mainFile: "Demo.gam", starters: ["basic-demo"] }).length, 0);
});

test("unknown tool terms do not imply placeholder art, and actual placeholders still warn", () => {
  const base = small("provenance-example");
  const item = (terms: string | null, modifications: string) => {
    const fixture: ContentPack = {
      ...base,
      manifest: { ...base.manifest, sources: base.manifest.sources.map((source) => ({ ...source, terms, modifications })) },
    };
    return packStarter({ release: "test", packs: [fixture] }, fixture.manifest.id, { id: fixture.manifest.id, excludes: [] });
  };
  const unverified = item("The provider terms are unverified.", "Finished art.");
  equal(unverified.unavailable, null);
  match(unverified.provenance, /terms.*not.*verified/i);
  doesNotMatch(unverified.provenance, /placeholder|not for release/i);
  const placeholder = item(null, "Placeholder study.");
  match(placeholder.provenance, /placeholder.*not for release/i);
  doesNotMatch(placeholder.provenance, /terms.*not.*verified/i);
  const both = item("The provider terms are unverified.", "Placeholder study.");
  match(both.provenance, /placeholder.*not for release/i);
  match(both.provenance, /terms.*not.*verified/i);
});

test("the extras show their CC0 provenance and an uncleared pack still warns before installation", () => {
  const extras = STARTER_DEFINITIONS.find((definition) => definition.id === "people-creatures-extras");
  ok(extras !== undefined && extras.unavailable === null, "the extras stay selectable");
  match(extras?.provenance ?? "", /^CC0-1\.0, as recorded per file in the pack and copied to Notices\/people-creatures-extras\.md\./);
  doesNotMatch(extras?.provenance ?? "", /not for release/);
  const plain = STARTER_DEFINITIONS.find((definition) => definition.id === "start-board");
  doesNotMatch(plain?.provenance ?? "", /not for release/, "an item with no warning shows none");
  const base = unclearedPack();
  const uncleared = packStarter({ release: "test", packs: [base] }, "uncleared", { id: "uncleared", excludes: [] });
  match(uncleared.provenance, /^NOASSERTION, as recorded per file in the pack and copied to Notices\/uncleared\.md\. Rights are not cleared for this pack; not for release\.$/);
  const unknownTerms: ContentPack = { ...base, manifest: { ...base.manifest, sources: base.manifest.sources.map((source) => ({ ...source, terms: "Provider terms were not recorded." })) } };
  const combined = packStarter({ release: "test", packs: [unknownTerms] }, "uncleared", { id: "uncleared", excludes: [] });
  match(combined.provenance, /Rights are not cleared.*Some source terms were not recorded/);
  doesNotMatch(combined.provenance, /dedication/i);
});

test("creating the Demo writes its board, character and items, sets the start in the main file, and leaves Blank empty", async () => {
  const host = createMemoryPlatformServices({ files: {} });
  const created = await createNewProject(host.fs, { gameName: "BASIC DEMO", mainFile: "Demo.gam", starters: ["basic-demo"] });
  ok(created.ok, created.ok ? "" : created.message);
  if (!created.ok) return;
  equal(created.written.length, OPENING.manifest.files.length + 1);
  const main = readMainFile(new BinaryReader(host.bytesOf("Main/Demo.gam") ?? new Uint8Array(), "Main/Demo.gam"));
  ok(main.ok);
  if (main.ok) {
    equal(main.value.gameTitle, "BASIC DEMO");
    deepEqual([main.value.initBoard, main.value.initChar, main.value.startupPrg, main.value.menuPlugin, main.value.fightPlugin, main.value.gameOverPrg], ["home.brd", "rowan.tem", "", "tk3menu.dll", "tk3fight.dll", "game-over.prg"]);
    equal(main.value.fightingDisabled, 1, "random battles are disabled for the whole game");
  }
  const board = readBoard(new BinaryReader(host.bytesOf("Boards/home.brd") ?? new Uint8Array(), "Boards/home.brd"));
  ok(board.ok);
  if (board.ok) {
    deepEqual([board.value.sizeX, board.value.sizeY, board.value.sizeL], [20, 15, 2]);
    equal(board.value.sprites[0]?.itemFile, "mum.itm");
    deepEqual(board.value.properties.start, { x: 320, y: 400, layer: 1 });
    equal(board.value.properties.enterPrg, "home-enter.prg");
    equal(board.value.properties.allowBattles, 0);
    deepEqual(board.value.vectors.filter((vector) => vector.type === 1).map((vector) => vector.handle), [
      "North wall", "West wall", "East wall", "South wall west", "South wall east",
      "plant-monstera Footprint", "sofa-teal Footprint", "table-coffee Footprint",
      "bookcase-low Footprint", "counter-kitchen-sink Footprint", "fridge-green Footprint",
    ]);
    deepEqual(board.value.vectors.filter((vector) => vector.type === 2).map((vector) => vector.handle), [], "no under-vector promotes floor over a sprite (#4606)");
  }
  const mum = readItem(new BinaryReader(host.bytesOf("Item/mum.itm") ?? new Uint8Array()));
  ok(mum.ok);
  const pose = "characters/mum/yoga-tree.anm";
  for (const directions of [mum.value.movementAnimations, mum.value.idleAnimations]) {
    ok(directions, "Mum needs both initial and idle animations");
    deepEqual(directions, [pose, pose, pose, pose, "", "", "", ""], "diagonal turns fall back to the same mat pose");
  }
  const clip = readAnimation(new BinaryReader(host.bytesOf(`Misc/${pose}`) ?? new Uint8Array()));
  ok(clip.ok);
  const frame = clip.value.frames[0]?.image;
  equal(frame, "characters/mum/yoga-tree-01.png");
  const proof = join(repoRoot, "media/basic-demo/workbench/people-creatures/proof/candidate-mum-yoga");
  deepEqual(host.bytesOf(`Bitmap/${frame}`), new Uint8Array(readFileSync(join(proof, "mum-yoga-32x64.png"))));
  const supplied = JSON.parse(readFileSync(join(proof, "supplied-mum-hashes.json"), "utf8")) as Record<string, string>;
  for (const [path, digest] of Object.entries(supplied)) {
    if (path.endsWith("/atlas.png")) continue; // Only the individual frames and clips ship.
    equal(createHash("sha256").update(host.bytesOf(path) ?? new Uint8Array()).digest("hex"), digest, path);
  }
  const character = readCharacter(new BinaryReader(host.bytesOf("Chrs/rowan.tem") ?? new Uint8Array(), "Chrs/rowan.tem"));
  ok(character.ok);
  if (character.ok) {
    equal(character.value.name, "Rowan");
    deepEqual([...character.value.bodySlots], [0, 1, 1, 1, 1, 1, 1], "the hand and body slots can hold equipment");
    deepEqual(character.value.movementAnimations, ["characters/hero/walk-south.anm", "characters/hero/walk-north.anm", "characters/hero/walk-east.anm", "characters/hero/walk-west.anm", "", "", "", ""]);
  }
  const foil = readItem(new BinaryReader(host.bytesOf("Item/fencing-foil.itm") ?? new Uint8Array()));
  ok(foil.ok);
  if (foil.ok) {
    equal(foil.value.name, "Fencing Foil");
    deepEqual([...foil.value.equipSlots], [0, 0, 0, 0, 1, 0, 0, 0], "the foil goes in the right hand (item flag 4)");
    deepEqual([...foil.value.equipBonus], [0, 0, 3, 0]);
  }
  const jacket = readItem(new BinaryReader(host.bytesOf("Item/varsity-jacket.itm") ?? new Uint8Array()));
  ok(jacket.ok);
  if (jacket.ok) deepEqual([...jacket.value.equipSlots], [0, 0, 0, 0, 0, 1, 0, 0], "the jacket is body armour (item flag 5)");
  const lunch = readItem(new BinaryReader(host.bytesOf("Item/packed-lunch.itm") ?? new Uint8Array()));
  ok(lunch.ok);
  if (lunch.ok) deepEqual([lunch.value.menuUsable, lunch.value.battleUsable, lunch.value.menuUseHp, lunch.value.battleUseHp], [1, 1, 20, 20]);
  equal(utf8Decode(host.bytesOf("Prg/home-enter.prg") ?? new Uint8Array()).includes("phone_msg_1_text"), true);
  ok(host.bytesOf("Notices/basic-demo-opening.md") !== undefined, "the notice travels with the game");

  const blank = createMemoryPlatformServices({ files: {} });
  const empty = await createNewProject(blank.fs, { gameName: "Blank", mainFile: "Blank.gam", starters: [] });
  ok(empty.ok);
  deepEqual(empty.ok ? empty.written : [], ["Main/Blank.gam"], "Blank writes only the main file; nothing of the Demo appears");
});

test("the contents summary before writing is the plan's own numbers, and the plan carries the Demo's files in order", async () => {
  const planned = planContentInstall(BUNDLED_CATALOG, ["basic-demo-opening"]);
  ok(planned.ok);
  if (!planned.ok) return;
  const text = describeContentInstall(planned.plan);
  match(text, new RegExp(`^${planned.plan.files.length} files \\((?:\\d+ KB|[\\d.]+ MB)\\)`));
  match(text, /random battles disabled/);
  const checked = await verifyContentInstall(planned.plan);
  ok(checked.ok);
  const contribution = contentContribution(planned.plan, checked.files);
  deepEqual(contribution.files.map((file) => file.path), planned.plan.files.map((file) => file.path));
  deepEqual(contribution.main, { initBoard: "home.brd", initChar: "rowan.tem", startupPrg: "", menuPlugin: "tk3menu.dll", fightPlugin: "tk3fight.dll", gameOverPrg: "game-over.prg", fightingDisabled: 1, packagePlugins: ["stock_battle", "stock_menu", "game_menu"] });
  const project = planNewProject({ gameName: "Demo", mainFile: "Demo.gam", starters: ["basic-demo"] });
  ok(project.ok);
  if (project.ok) deepEqual(project.plan.files.at(-1)?.role, "main", "the main file is still written last");
  const unavailable = packStarter({ release: "test", packs: [] }, "absent", { id: "absent", excludes: [] });
  equal(unavailable.unavailable, '"absent" is not in this release.');
  equal(unavailable.contribute, null);
});

test("every pack manifest in the repository is valid, and each file's recorded purpose and source exist", () => {
  const contentRoot = join(repoRoot, "content");
  const manifests = readdirSync(contentRoot, { recursive: true, encoding: "utf8" }).filter((entry) => entry.endsWith("pack.json"));
  ok(manifests.length >= 1);
  for (const entry of manifests) {
    const parsed = parsePackManifest(readFileSync(join(contentRoot, entry), "utf8"));
    ok(parsed.ok, parsed.ok ? "" : `${entry}: ${parsed.problems.join(" ")}`);
    if (!parsed.ok) continue;
    const manifestText = JSON.parse(JSON.stringify(parsed.manifest)) as PackManifest;
    const sources = new Set(manifestText.sources.map((source) => source.id));
    for (const file of manifestText.files) ok(sources.has(file.source), `${entry}: ${file.path}`);
    if (manifestText.kind === "demo") ok(manifestText.start !== undefined && (manifestText.state?.length ?? 0) > 0, `${entry} records its start and its persisted keys`);
  }
});

/** A manifest built from exact file bytes, for dependency-subset cases. */
function fixturePack(
  id: string,
  kind: "library" | "theme",
  files: readonly { readonly path: string; readonly bytes: Uint8Array; readonly purpose: string }[],
  dependsOn: readonly { readonly id: string; readonly version: string }[] = [],
  selection?: Readonly<Record<string, readonly string[]>>,
  authoring?: Readonly<Record<string, readonly string[]>>,
): ContentPack {
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const text = JSON.stringify({
    schema: "tkr.content-pack",
    schemaVersion: 1,
    id,
    version: "1.0.0",
    kind,
    title: id,
    summary: `${id} pack`,
    dependsOn,
    compatibility: { tileSize: null, actorCell: null, view: null, notes: "" },
    licences: [{ id: "mit", spdx: "MIT", statement: "MIT" }],
    sources: [{ id: "authored", method: "manual", tool: null, terms: null, inputs: [], modifications: "none", licence: "mit" }],
    files: sorted.map((file) => ({ path: file.path, bytes: file.bytes.byteLength, sha256: createHash("sha256").update(file.bytes).digest("hex"), purpose: file.purpose, source: "authored" })),
    ...(selection === undefined ? {} : { selection }),
    ...(authoring === undefined ? {} : { authoring }),
  });
  return pack(id, text, Object.fromEntries(sorted.map((file) => [file.path, file.bytes])));
}

test("only a theme may carry a selection, and its paths must be project-relative and unique", () => {
  const problems = (text: string): string => {
    const parsed = parsePackManifest(text);
    equal(parsed.ok, false);
    return parsed.ok ? "" : parsed.problems.join(" ");
  };
  match(problems(manifest({ selection: { "theme-icons": ["Bitmap/library/icons/a.png"] } })), /selection is only for kind "theme"/);
  match(problems(manifest({ authoring: { "theme-icons": ["Tiles/stamp.tkrpack"] } })), /authoring is only for kind "theme"/);
  match(problems(manifest({ kind: "theme", selection: { "theme-icons": ["../escape.png"] } })), /\.\./);
  match(problems(manifest({ kind: "theme", selection: { "theme-icons": ["Bitmap/a.png", "bitmap/A.png"] } })), /listed twice/);
});

test("a theme selection installs only its named dependency files through creation and export", async () => {
  const iconA = utf8Encode("icon-a-exact-bytes");
  const iconB = utf8Encode("icon-b-must-not-be-installed");
  const atlas = encodeScenePng({ w: 2, h: 2, rgba: new Uint8Array(16).fill(255) });
  const stampText = writeAssetPack({
    contract: ASSET_PACK_CONTRACT,
    version: ASSET_PACK_VERSION,
    name: "Theme stamp",
    projection: "2d",
    grid: { tileWidth: 16, tileHeight: 16 },
    sources: [{ id: "atlas", file: "Bitmap/theme-atlas.png" }],
    assets: [{ id: "theme-stamp", name: "Theme stamp", kind: "prop", anchor: { x: 0, y: 0, snap: "bottom-center" }, visuals: [{ source: "atlas", rect: [0, 0, 1, 1] }] }],
  });
  if (!stampText.ok) throw new Error(stampText.problems.map((problem) => problem.message).join("; "));
  const stampBytes = utf8Encode(stampText.text);
  const library = fixturePack("theme-icons", "library", [
    { path: "Bitmap/library/icons/a.png", bytes: iconA, purpose: "selected icon" },
    { path: "Bitmap/library/icons/b.png", bytes: iconB, purpose: "unselected icon" },
    { path: "Tiles/theme-stamp.tkrpack", bytes: stampBytes, purpose: "editor stamp document" },
    { path: "Bitmap/theme-atlas.png", bytes: atlas, purpose: "stamp atlas" },
    { path: "Notices/Theme-Icons.md", bytes: utf8Encode("# Theme-Icons\n"), purpose: "notice" },
  ]);
  const projectFrame = utf8Encode("theme-frame-exact-bytes");
  const theme = fixturePack("round-theme", "theme", [
    { path: "Bitmap/theme/frame.png", bytes: projectFrame, purpose: "theme frame" },
    { path: "Notices/round-theme.md", bytes: utf8Encode("# round-theme\n"), purpose: "notice" },
  ], [{ id: "theme-icons", version: "1.0.0" }], { "theme-icons": ["Bitmap/library/icons/a.png", "Bitmap/theme-atlas.png"] }, { "theme-icons": ["Tiles/theme-stamp.tkrpack"] });
  const catalog: ContentCatalog = { release: "theme-test", packs: [library, theme] };

  const planned = planContentInstall(catalog, ["round-theme"]);
  ok(planned.ok, planned.ok ? "" : planned.problems.join(" "));
  if (!planned.ok) return;
  const paths = planned.plan.files.map((file) => file.path);
  ok(paths.includes("Bitmap/library/icons/a.png"));
  ok(paths.includes("Notices/Theme-Icons.md"), "the dependency notice is matched case-insensitively and keeps its manifest spelling");
  ok(paths.includes("Bitmap/theme/frame.png"));
  ok(paths.includes("Tiles/theme-stamp.tkrpack"), "an authored editor stamp is installed in the authoring project");
  ok(paths.includes("Bitmap/theme-atlas.png"), "the stamp's source atlas is installed");
  ok(!paths.includes("Bitmap/library/icons/b.png"), "an unselected dependency file is not installed");
  const verified = await verifyContentInstall(planned.plan);
  ok(verified.ok, verified.ok ? "" : verified.message);

  const missing = fixturePack("round-theme", "theme", [
    { path: "Bitmap/theme/frame.png", bytes: projectFrame, purpose: "theme frame" },
    { path: "Notices/round-theme.md", bytes: utf8Encode("# round-theme\n"), purpose: "notice" },
  ], [{ id: "theme-icons", version: "1.0.0" }], { "theme-icons": ["Bitmap/library/icons/missing.png"] });
  const refused = planContentInstall({ release: "theme-test", packs: [library, missing] }, ["round-theme"]);
  ok(!refused.ok);
  if (!refused.ok) match(refused.problems.join(" "), /does not contain/);

  const missingAuthoring = fixturePack("round-theme", "theme", [
    { path: "Bitmap/theme/frame.png", bytes: projectFrame, purpose: "theme frame" },
    { path: "Notices/round-theme.md", bytes: utf8Encode("# round-theme\n"), purpose: "notice" },
  ], [{ id: "theme-icons", version: "1.0.0" }], {}, { "theme-icons": ["Tiles/missing.tkrpack"] });
  const missingAuthoringPlan = planContentInstall({ release: "theme-test", packs: [library, missingAuthoring] }, ["round-theme"]);
  ok(!missingAuthoringPlan.ok);
  if (!missingAuthoringPlan.ok) match(missingAuthoringPlan.problems.join(" "), /authoring names Tiles\/missing\.tkrpack/);

  const invalidStampLibrary = fixturePack("invalid-stamp", "library", [
    { path: "Tiles/invalid-stamp.tkrpack", bytes: utf8Encode("not a native stamp"), purpose: "invalid stamp" },
    { path: "Notices/invalid-stamp.md", bytes: utf8Encode("# invalid-stamp\n"), purpose: "notice" },
  ]);
  const invalidStamp = fixturePack("round-theme", "theme", [
    { path: "Bitmap/theme/frame.png", bytes: projectFrame, purpose: "theme frame" },
    { path: "Notices/round-theme.md", bytes: utf8Encode("# round-theme\n"), purpose: "notice" },
  ], [{ id: "invalid-stamp", version: "1.0.0" }], {}, { "invalid-stamp": ["Tiles/invalid-stamp.tkrpack"] });
  const invalidStampPlan = planContentInstall({ release: "theme-test", packs: [invalidStampLibrary, invalidStamp] }, ["round-theme"]);
  ok(invalidStampPlan.ok, invalidStampPlan.ok ? "" : invalidStampPlan.problems.join(" "));
  if (invalidStampPlan.ok) {
    const invalidStampCheck = await verifyContentInstall(invalidStampPlan.plan);
    ok(!invalidStampCheck.ok);
    if (!invalidStampCheck.ok) match(invalidStampCheck.message, /readable native asset-pack stamp/);
  }

  const missingAtlasStamp = writeAssetPack({
    contract: ASSET_PACK_CONTRACT, version: ASSET_PACK_VERSION, name: "Missing atlas stamp", projection: "2d", grid: { tileWidth: 16, tileHeight: 16 },
    sources: [{ id: "atlas", file: "Bitmap/missing-atlas.png" }],
    assets: [{ id: "missing", name: "Missing", kind: "prop", anchor: { x: 0, y: 0, snap: "bottom-center" }, visuals: [{ source: "atlas", rect: [0, 0, 1, 1] }] }],
  });
  if (!missingAtlasStamp.ok) throw new Error(missingAtlasStamp.problems.map((problem) => problem.message).join("; "));
  const missingAtlasLibrary = fixturePack("missing-atlas", "library", [
    { path: "Tiles/missing-atlas.tkrpack", bytes: utf8Encode(missingAtlasStamp.text), purpose: "stamp with missing atlas" },
    { path: "Notices/missing-atlas.md", bytes: utf8Encode("# missing-atlas\n"), purpose: "notice" },
  ]);
  const missingAtlasTheme = fixturePack("missing-atlas-theme", "theme", [
    { path: "Bitmap/theme/missing-atlas.png", bytes: utf8Encode("missing atlas theme"), purpose: "theme asset" },
    { path: "Notices/missing-atlas-theme.md", bytes: utf8Encode("# missing-atlas-theme\n"), purpose: "notice" },
  ], [{ id: "missing-atlas", version: "1.0.0" }], {}, { "missing-atlas": ["Tiles/missing-atlas.tkrpack"] });
  const missingAtlasPlan = planContentInstall({ release: "missing-atlas-test", packs: [missingAtlasLibrary, missingAtlasTheme] }, ["missing-atlas-theme"]);
  ok(missingAtlasPlan.ok, missingAtlasPlan.ok ? "" : missingAtlasPlan.problems.join(" "));
  if (missingAtlasPlan.ok) {
    const missingAtlasCheck = await verifyContentInstall(missingAtlasPlan.plan);
    ok(!missingAtlasCheck.ok);
    if (!missingAtlasCheck.ok) match(missingAtlasCheck.message, /Bitmap\/missing-atlas\.png is not in the installed assets/);
  }

  const sceneAuthoring = fixturePack("round-theme", "theme", [
    { path: "Bitmap/theme/frame.png", bytes: projectFrame, purpose: "theme frame" },
    { path: "Notices/round-theme.md", bytes: utf8Encode("# round-theme\n"), purpose: "notice" },
  ], [{ id: "theme-icons", version: "1.0.0" }], {}, { "theme-icons": ["Tiles/editor.tkrscn"] });
  const sceneRefused = planContentInstall({ release: "theme-test", packs: [{ ...library, manifest: { ...library.manifest, files: [...library.manifest.files, { path: "Tiles/editor.tkrscn", bytes: 1, sha256: "0".repeat(64), purpose: "scene", source: "authored" }].sort((a, b) => a.path < b.path ? -1 : 1) } }, sceneAuthoring] }, ["round-theme"]);
  ok(!sceneRefused.ok);
  if (!sceneRefused.ok) match(sceneRefused.problems.join(" "), /only \.tkrpack stamp documents are supported/);

  const nonDependency = fixturePack("round-theme", "theme", [
    { path: "Bitmap/theme/frame.png", bytes: projectFrame, purpose: "theme frame" },
    { path: "Notices/round-theme.md", bytes: utf8Encode("# round-theme\n"), purpose: "notice" },
  ], [], { "theme-icons": ["Bitmap/library/icons/a.png"] });
  const notDirect = planContentInstall({ release: "theme-test", packs: [library, nonDependency] }, ["round-theme"]);
  ok(!notDirect.ok);
  if (!notDirect.ok) match(notDirect.problems.join(" "), /not one of its direct dependencies/);

  const wrapper = fixturePack("wrapper", "library", [
    { path: "Bitmap/wrapper.png", bytes: utf8Encode("wrapper"), purpose: "wrapper asset" },
    { path: "Notices/wrapper.md", bytes: utf8Encode("# wrapper\n"), purpose: "notice" },
  ], [{ id: "theme-icons", version: "1.0.0" }]);
  for (const order of [["round-theme", "theme-icons"], ["theme-icons", "round-theme"]]) {
    const fullRoot = planContentInstall({ release: "theme-test", packs: [library, theme] }, order);
    ok(fullRoot.ok, fullRoot.ok ? "" : fullRoot.problems.join(" "));
    if (fullRoot.ok) ok(fullRoot.plan.files.some((file) => file.path === "Bitmap/library/icons/b.png"), `an explicit library root wins in order ${order.join(",")}`);
  }
  for (const order of [["round-theme", "wrapper"], ["wrapper", "round-theme"]]) {
    const shared = planContentInstall({ release: "theme-test", packs: [library, theme, wrapper] }, order);
    ok(shared.ok, shared.ok ? "" : shared.problems.join(" "));
    if (shared.ok) ok(shared.plan.files.some((file) => file.path === "Bitmap/library/icons/b.png"), `an unrestricted transitive request wins in order ${order.join(",")}`);
  }

  const inheritedLibrary = fixturePack("constructor", "library", [
    { path: "Bitmap/library/icons/a.png", bytes: iconA, purpose: "selected icon" },
    { path: "Bitmap/library/icons/b.png", bytes: iconB, purpose: "unselected icon" },
    { path: "Notices/constructor.md", bytes: utf8Encode("# constructor\n"), purpose: "notice" },
  ]);
  const emptySelection = fixturePack("empty-selection", "theme", [
    { path: "Bitmap/theme/empty.png", bytes: utf8Encode("empty theme"), purpose: "theme asset" },
    { path: "Notices/empty-selection.md", bytes: utf8Encode("# empty-selection\n"), purpose: "notice" },
  ], [{ id: "constructor", version: "1.0.0" }], {});
  const subsetSelection = fixturePack("subset-selection", "theme", [
    { path: "Bitmap/theme/subset.png", bytes: utf8Encode("subset theme"), purpose: "theme asset" },
    { path: "Notices/subset-selection.md", bytes: utf8Encode("# subset-selection\n"), purpose: "notice" },
  ], [{ id: "constructor", version: "1.0.0" }], { constructor: ["Bitmap/library/icons/a.png"] });
  for (const order of [["empty-selection", "subset-selection"], ["subset-selection", "empty-selection"]]) {
    const inherited = planContentInstall({ release: "theme-test", packs: [inheritedLibrary, emptySelection, subsetSelection] }, order);
    ok(inherited.ok, inherited.ok ? "" : inherited.problems.join(" "));
    if (inherited.ok) ok(inherited.plan.files.some((file) => file.path === "Bitmap/library/icons/b.png"), `an empty selection accepts an inherited key in order ${order.join(",")}`);
  }

  const editorOnly = fixturePack("theme-icons", "library", [
    { path: "Bitmap/library/icons/a.png", bytes: iconA, purpose: "selected icon" },
    { path: "Notices/Theme-Icons.md", bytes: utf8Encode("# Theme-Icons\n"), purpose: "notice" },
    { path: "Tiles/editor.tkrTst", bytes: utf8Encode("editor only"), purpose: "editor tiles" },
  ]);
  const strips = fixturePack("round-theme", "theme", [
    { path: "Bitmap/theme/frame.png", bytes: projectFrame, purpose: "theme frame" },
    { path: "Notices/round-theme.md", bytes: utf8Encode("# round-theme\n"), purpose: "notice" },
  ], [{ id: "theme-icons", version: "1.0.0" }], { "theme-icons": ["Tiles/editor.tkrTst"] });
  const stripped = planContentInstall({ release: "theme-test", packs: [editorOnly, strips] }, ["round-theme"]);
  ok(!stripped.ok);
  if (!stripped.ok) match(stripped.problems.join(" "), /exporter strips/);

  const host = createMemoryPlatformServices({ files: {} });
  const base = STARTER_DEFINITIONS.filter((definition) => ["start-program", "start-board", "start-character"].includes(definition.id));
  const starters = [...base, packStarter(catalog, "round-theme", { id: "round-theme", excludes: [] })];
  const created = await createNewProject(host.fs, { gameName: "Theme Round Trip", mainFile: "Theme.gam", starters: starters.map((definition) => definition.id) }, starters);
  ok(created.ok, created.ok ? "" : created.message);
  const installedA = await host.fs.read("Bitmap/library/icons/a.png");
  const installedB = await host.fs.read("Bitmap/library/icons/b.png");
  ok(installedA.ok && Buffer.from(installedA.value).equals(Buffer.from(iconA)));
  equal(installedB.ok, false, "the unselected icon was never written");
  const installedStamp = await host.fs.read("Tiles/theme-stamp.tkrpack");
  ok(installedStamp.ok && Buffer.from(installedStamp.value).equals(Buffer.from(stampBytes)), "the editor stamp is written into the authoring project with exact bytes");
  const installedAtlas = await host.fs.read("Bitmap/theme-atlas.png");
  ok(installedAtlas.ok && Buffer.from(installedAtlas.value).equals(Buffer.from(atlas)), "the stamp atlas is installed with exact bytes");
  if (installedStamp.ok && installedAtlas.ok) {
    const installedPack = readAssetPack(utf8Decode(installedStamp.value));
    ok(installedPack.ok, installedPack.ok ? "" : installedPack.problems.map((problem) => problem.message).join("; "));
    if (installedPack.ok) {
      const scene: Scene = {
        contract: "scene", version: "1.0.0-pre.1", projection: "2d", size: { width: 8, height: 8 }, floors: [{ id: "ground" }],
        placedPacks: [{ instanceId: "theme-stamp", pack: "Tiles/theme-stamp.tkrpack", asset: "theme-stamp", floor: "ground", x: 2, y: 2 }],
      };
      const placement = await lowerScenePackImages(scene, "Boards/theme.tkrscn", async () => installedPack.assetPack, async (path) => path === "Bitmap/theme-atlas.png" ? installedAtlas.value : null);
      ok(placement.ok, placement.ok ? "" : placement.problems.map((problem) => problem.message).join("; "));
      if (placement.ok) {
        equal(placement.images.length, 1);
        equal(placement.outputs.length, 1);
      }
    }
  }

  const workspace = createDocumentWorkspace({ projectId: "theme-round-trip", services: host });
  const outcome = await prepareGamePackage({
    projectId: "theme-round-trip",
    signal: new AbortController().signal,
    checkInputState: null,
    workspace,
    services: {
      fs: host.fs,
      packageExport: {
        async sha256(bytes: Uint8Array) { return platformOk(createHash("sha256").update(bytes).digest("hex")); },
        async downloadFile() { return platformOk(undefined); },
      },
    },
    mainPath: "Main/Theme.gam",
    version: "0.1.0",
  });
  ok(outcome.ok, outcome.ok ? "" : outcome.message);
  if (!outcome.ok) return;
  const archive = readZip(outcome.value.package.bytes, outcome.value.package.fileName);
  ok(archive.ok, archive.ok ? "" : archive.error.message);
  if (!archive.ok) return;
  const exported = new Map(archive.value.map((file) => [file.path, file.bytes]));
  const exportedA = exported.get("Bitmap/library/icons/a.png");
  ok(exportedA !== undefined, "the selected dependency file is exported");
  if (exportedA !== undefined) ok(Buffer.from(exportedA).equals(Buffer.from(iconA)), "its bytes and path are unchanged, so references stay valid");
  ok(!exported.has("Bitmap/library/icons/b.png"));
  ok(!exported.has("Tiles/theme-stamp.tkrpack"), "the exporter strips the authoring-only stamp from the runtime ZIP");
  const exportedAtlas = exported.get("Bitmap/theme-atlas.png");
  ok(exportedAtlas !== undefined && Buffer.from(exportedAtlas).equals(Buffer.from(atlas)), "the stamp's atlas remains a playable runtime file");
  ok(exported.has("Bitmap/theme/frame.png"));
  const notice = exported.get("Notices/Theme-Icons.md");
  ok(notice !== undefined, "the accepted notice spelling is exported");
  if (notice !== undefined) ok(Buffer.from(notice).equals(Buffer.from(utf8Encode("# Theme-Icons\n"))), "its exact bytes are exported");
});


test("a planned animation is checked through its selected supplier, not an unselected pack at the same path", () => {
  const clip = OPENING.read("Misc/characters/hero/walk-east.anm");
  if (clip === undefined) throw new Error("the opening pack must carry the hero walk clip");
  const frames = Object.fromEntries(["east-01.png", "east-02.png", "east-03.png", "east-04.png"].map((name) => [`Bitmap/characters/hero/${name}`, OPENING.read(`Bitmap/characters/hero/${name}`)!]));
  const validLibrary = fixturePack("supplier-valid", "library", [
    { path: "Misc/characters/hero/walk-east.anm", bytes: clip, purpose: "selected clip" },
    ...Object.entries(frames).map(([path, bytes]) => ({ path, bytes, purpose: "frame" })),
    { path: "Notices/supplier-valid.md", bytes: utf8Encode("# supplier-valid\n"), purpose: "notice" },
  ]);
  const brokenLibrary = fixturePack("supplier-broken", "library", [
    { path: "Misc/characters/hero/walk-east.anm", bytes: clip.slice(0, 16), purpose: "unselected broken clip" },
    { path: "Notices/supplier-broken.md", bytes: utf8Encode("# supplier-broken\n"), purpose: "notice" },
  ]);
  const theme = fixturePack("supplier-theme", "theme", [
    { path: "Bitmap/theme/supplier.png", bytes: utf8Encode("supplier theme"), purpose: "theme asset" },
    { path: "Notices/supplier-theme.md", bytes: utf8Encode("# supplier-theme\n"), purpose: "notice" },
  ], [{ id: "supplier-valid", version: "1.0.0" }], { "supplier-valid": ["Misc/characters/hero/walk-east.anm", ...Object.keys(frames)] });
  const planned = planContentInstall({ release: "supplier-test", packs: [validLibrary, brokenLibrary, theme] }, ["supplier-theme"]);
  ok(planned.ok, planned.ok ? "" : planned.problems.join(" "));
  if (!planned.ok) return;
  const closure = animationClosureProblems(planned.plan.files.map((file) => file.path), (path) => planned.plan.files.find((file) => file.path === path)?.read());
  deepEqual(closure, []);
});

test("authoring stamps use editor source paths, decode images and fit their crops", async () => {
  const png = encodeScenePng({ w: 2, h: 2, rgba: new Uint8Array(16).fill(255) });
  const stampText = (source: string, rect: readonly [number, number, number, number], transparent?: { readonly mode: "colorKey"; readonly color: readonly [number, number, number] }): string => {
    const written = writeAssetPack({
      contract: ASSET_PACK_CONTRACT, version: ASSET_PACK_VERSION, name: "Stamp", projection: "2d", grid: { tileWidth: 16, tileHeight: 16 },
      sources: [{ id: "atlas", file: source, ...(transparent === undefined ? {} : { transparent }) }],
      assets: [{ id: "stamp", name: "Stamp", kind: "prop", anchor: { x: 0, y: 0, snap: "bottom-center" }, visuals: [{ source: "atlas", rect }] }],
    });
    if (!written.ok) throw new Error(written.problems.map((problem) => problem.message).join("; "));
    return written.text;
  };
  const check = async (stamp: string, atlasBytes: Uint8Array = png, atlasPath = "Bitmap/atlas.png") => {
    const library = fixturePack("stamp-source", "library", [
      { path: "Tiles/source.tkrpack", bytes: utf8Encode(stamp), purpose: "stamp" },
      { path: atlasPath, bytes: atlasBytes, purpose: "atlas" },
      { path: "Notices/stamp-source.md", bytes: utf8Encode("# stamp-source\n"), purpose: "notice" },
    ]);
    const theme = fixturePack("stamp-source-theme", "theme", [
      { path: "Bitmap/theme/source.png", bytes: utf8Encode("theme"), purpose: "theme asset" },
      { path: "Notices/stamp-source-theme.md", bytes: utf8Encode("# theme\n"), purpose: "notice" },
    ], [{ id: "stamp-source", version: "1.0.0" }], { "stamp-source": [atlasPath] }, { "stamp-source": ["Tiles/source.tkrpack"] });
    const planned = planContentInstall({ release: "stamp-source-test", packs: [library, theme] }, ["stamp-source-theme"]);
    ok(planned.ok, planned.ok ? "" : planned.problems.join(" "));
    if (!planned.ok) return null;
    return verifyContentInstall(planned.plan);
  };

  const good = await check(stampText("Bitmap/atlas.png", [0, 0, 1, 1]));
  ok(good?.ok, good?.ok ? "" : good?.message);

  const fake = await check(stampText("Bitmap/atlas.png", [0, 0, 1, 1]), utf8Encode("not a png"));
  ok(fake && !fake.ok);
  if (fake && !fake.ok) match(fake.message, /not a decodable image/);

  const backslash = await check(stampText("Bitmap\\atlas.png", [0, 0, 1, 1]));
  ok(backslash && !backslash.ok);
  if (backslash && !backslash.ok) match(backslash.message, /inside the project's Bitmap/);

  const media = await check(stampText("Media/atlas.png", [0, 0, 1, 1]));
  ok(media && !media.ok);
  if (media && !media.ok) match(media.message, /inside the project's Bitmap/);

  const crop = await check(stampText("Bitmap/atlas.png", [1, 1, 2, 2]));
  ok(crop && !crop.ok);
  if (crop && !crop.ok) match(crop.message, /crop is outside/);

  const jpegBytes = new Uint8Array(readFileSync(join(repoRoot, "packages", "editor-model", "test", "fixtures", "jpeg-2x2.jpg")));
  const wholeJpeg = await check(stampText("Bitmap/atlas.jpg", [0, 0, 2, 2]), jpegBytes, "Bitmap/atlas.jpg");
  ok(wholeJpeg?.ok, wholeJpeg?.ok ? "" : wholeJpeg?.message);
  const croppedJpeg = await check(stampText("Bitmap/atlas.jpg", [0, 0, 1, 1]), jpegBytes, "Bitmap/atlas.jpg");
  ok(croppedJpeg && !croppedJpeg.ok);
  if (croppedJpeg && !croppedJpeg.ok) match(croppedJpeg.message, /JPEG crop|colour-key/);
  const keyedJpeg = await check(stampText("Bitmap/atlas.jpg", [0, 0, 2, 2], { mode: "colorKey", color: [255, 255, 255] }), jpegBytes, "Bitmap/atlas.jpg");
  ok(keyedJpeg && !keyedJpeg.ok);
  if (keyedJpeg && !keyedJpeg.ok) match(keyedJpeg.message, /JPEG crop|colour-key/);
});

test("a validated authoring stamp and atlas place in a scene", async () => {
  const png = encodeScenePng({ w: 2, h: 2, rgba: new Uint8Array(16).fill(255) });
  const written = writeAssetPack({
    contract: ASSET_PACK_CONTRACT, version: ASSET_PACK_VERSION, name: "Placeable stamp", projection: "2d", grid: { tileWidth: 16, tileHeight: 16 },
    sources: [{ id: "atlas", file: "Bitmap/atlas.png" }],
    assets: [{ id: "stamp", name: "Stamp", kind: "prop", anchor: { x: 0, y: 0, snap: "bottom-center" }, visuals: [{ source: "atlas", rect: [0, 0, 1, 1] }] }],
  });
  if (!written.ok) throw new Error(written.problems.map((problem) => problem.message).join("; "));
  const stamp = readAssetPack(written.text);
  if (!stamp.ok) throw new Error(stamp.problems.map((problem) => problem.message).join("; "));
  const scene: Scene = {
    contract: "scene", version: "1.0.0-pre.1", projection: "2d", size: { width: 8, height: 8 }, floors: [{ id: "ground" }],
    placedPacks: [{ instanceId: "stamp", pack: "Tiles/source.tkrpack", asset: "stamp", floor: "ground", x: 4, y: 4 }],
  };
  const lower = await lowerScenePackImages(scene, "Boards/source.tkrscn", async () => stamp.assetPack, async (path) => path === "Bitmap/atlas.png" ? png : null);
  ok(lower.ok, lower.ok ? "" : lower.problems.map((problem) => problem.message).join("; "));
  if (lower.ok) {
    equal(lower.images.length, 1);
    equal(lower.outputs.length, 1);
    const placed = decodeTexture(lower.outputs[0]!.bytes);
    ok(placed.ok);
  }
});

test("the shipped demo theme installs and exports exactly its complete selected set", async () => {
  const catalog = BUNDLED_CATALOG;
  const theme = catalog.packs.find((candidate) => candidate.manifest.id === "demo-theme-props");
  ok(theme !== undefined, "the bundled catalog carries the demo theme");
  if (theme === undefined) return;
  const selection = theme.manifest.selection;
  ok(selection !== undefined, "the shipped theme declares its selection");
  if (selection === undefined) return;
  const intendedIcons = [
    "Bitmap/library/icons/action-attack.png",
    "Bitmap/library/icons/action-heal.png",
    "Bitmap/library/icons/chest-treasure.png",
    "Bitmap/library/icons/herb-moonleaf.png",
    "Bitmap/library/icons/herb-redcap.png",
    "Bitmap/library/icons/herb-sunbell.png",
    "Bitmap/library/icons/lunch-packed.png",
    "Bitmap/library/icons/mascot-trophy.png",
    "Bitmap/library/icons/pendant-potential.png",
    "Bitmap/library/icons/potion-antidote.png",
    "Bitmap/library/icons/potion-health.png",
    "Bitmap/library/icons/potion-magic.png",
  ];
  const intendedClips = [
    "Misc/library/effects/arcane-ward.anm",
    "Misc/library/effects/blossom-bloom.anm",
    "Misc/library/effects/bubble-burst.anm",
    "Misc/library/effects/focus-sparks.anm",
    "Misc/library/effects/poison-recovery.anm",
    "Misc/library/effects/rune-seal.anm",
    "Misc/library/effects/stun-stars.anm",
    "Misc/library/effects/sunburst-heal.anm",
  ];
  deepEqual([...(selection["item-icons"] ?? [])].sort(), [...intendedIcons].sort(), "the intended twelve icons are selected independently of the manifest");
  const selectedClips = (selection["combat-effects"] ?? []).filter((path) => path.endsWith(".anm"));
  deepEqual([...selectedClips].sort(), [...intendedClips].sort(), "all eight intended effect clips are selected independently");
  const intendedFrames = intendedClips.flatMap((clip) => {
    const name = clip.split("/").at(-1)!.replace(/\.anm$/, "");
    return Array.from({ length: 6 }, (_, index) => `Bitmap/library/effects/${name}/${name}-0${index + 1}.png`);
  });
  const selectedFrames = (selection["combat-effects"] ?? []).filter((path) => path.endsWith(".png"));
  deepEqual([...selectedFrames].sort(), [...intendedFrames].sort(), "every intended frame of every selected effect clip is selected independently");
  equal((selection["combat-effects"] ?? []).length, 56, "the selected effect set is eight clips plus their forty-eight frames");
  for (const [dependencyId, atlas] of [
    ["archived-vehicles", "Bitmap/library/props/vehicles.png"],
    ["archived-street-props", "Bitmap/library/props/street-props.png"],
    ["archived-lighting", "Bitmap/library/props/lighting.png"],
    ["world-props-additions", "Bitmap/library/props/world-props-additions.png"],
  ] as const) deepEqual(selection[dependencyId], [atlas], `${dependencyId} selects its source atlas`);
  const intendedStamps = [
    "Bitmap/library/packs/epic-33-vehicles.tkrpack",
    "Bitmap/library/packs/epic-33-street-props.tkrpack",
    "Bitmap/library/packs/epic-33-lighting.tkrpack",
    "Bitmap/library/packs/world-props-additions.tkrpack",
  ];
  const authoring = theme.manifest.authoring ?? {};
  deepEqual(Object.values(authoring).flat().sort(), [...intendedStamps].sort(), "all four intended stamps are authoring-selected independently");

  const planned = planContentInstall(catalog, ["demo-theme-props"]);
  ok(planned.ok, planned.ok ? "" : planned.problems.join(" "));
  if (!planned.ok) return;
  const expected = new Set<string>();
  for (const [dependencyId, paths] of Object.entries(selection)) {
    for (const path of paths) expected.add(path);
    expected.add(`Notices/${dependencyId}.md`);
  }
  for (const paths of Object.values(authoring)) for (const path of paths) expected.add(path);
  for (const file of theme.manifest.files) expected.add(file.path);
  const plannedPaths = planned.plan.files.map((file) => file.path);
  equal(plannedPaths.length, 84, "the complete theme install is 84 files");
  deepEqual([...plannedPaths].sort(), [...expected].sort(), "the install is exactly the selection, authoring docs, dependency notices and theme files");
  ok(!plannedPaths.includes("Bitmap/library/icons/duck-rubber.png"), "an unselected icon is not installed");
  const stamps = Object.values(authoring).flat();
  for (const stamp of stamps) ok(plannedPaths.includes(stamp), `${stamp} is installed for editor discovery`);
  const verified = await verifyContentInstall(planned.plan);
  ok(verified.ok, verified.ok ? "" : verified.message);
  for (const path of expected) {
    const owner = catalog.packs.find((candidate) => candidate.manifest.files.some((file) => file.path === path));
    const installed = planned.plan.files.find((file) => file.path === path);
    ok(owner !== undefined && installed !== undefined, path);
    if (owner !== undefined && installed !== undefined) {
      ok(Buffer.from(installed.read() ?? new Uint8Array()).equals(Buffer.from(owner.read(path) ?? new Uint8Array())), `${path} keeps its exact bytes`);
    }
  }

  const tamperedText = JSON.stringify({
    ...JSON.parse(JSON.stringify(theme.manifest)),
    selection: { ...selection, "item-icons": [...selection["item-icons"]!, "Bitmap/library/icons/missing.png"] },
  });
  const tampered = parsePackManifest(tamperedText);
  ok(tampered.ok, tampered.ok ? "" : tampered.problems.join(" "));
  if (!tampered.ok) return;
  const refused = planContentInstall({ release: catalog.release, packs: [...catalog.packs.filter((candidate) => candidate !== theme), { manifest: tampered.manifest, read: theme.read }] }, ["demo-theme-props"]);
  ok(!refused.ok);
  if (!refused.ok) match(refused.problems.join(" "), /does not contain/);

  const host = createMemoryPlatformServices({ files: {} });
  const base = STARTER_DEFINITIONS.filter((definition) => ["start-program", "start-board", "start-character"].includes(definition.id));
  const starters = [...base, packStarter(catalog, "demo-theme-props", { id: "demo-theme-props", excludes: [] })];
  const created = await createNewProject(host.fs, { gameName: "Theme Install", mainFile: "Theme.gam", starters: starters.map((definition) => definition.id) }, starters);
  ok(created.ok, created.ok ? "" : created.message);
  if (!created.ok) return;
  ok((await host.fs.read("Bitmap/library/icons/potion-health.png")).ok, "the selected icon is installed");
  equal((await host.fs.read("Bitmap/library/icons/duck-rubber.png")).ok, false, "the unselected icon is not installed");
  for (const stamp of stamps) {
    const installed = await host.fs.read(stamp);
    ok(installed.ok, `${stamp} is installed for editor discovery`);
    const owner = catalog.packs.find((candidate) => candidate.manifest.files.some((file) => file.path === stamp));
    if (installed.ok && owner !== undefined) ok(Buffer.from(installed.value).equals(Buffer.from(owner.read(stamp) ?? new Uint8Array())), `${stamp} installs exact bytes`);
  }
  const workspace = createDocumentWorkspace({ projectId: "demo-theme-install", services: host });
  const outcome = await prepareGamePackage({
    projectId: "demo-theme-install",
    signal: new AbortController().signal,
    checkInputState: null,
    workspace,
    services: {
      fs: host.fs,
      packageExport: {
        async sha256(bytes: Uint8Array) { return platformOk(createHash("sha256").update(bytes).digest("hex")); },
        async downloadFile() { return platformOk(undefined); },
      },
    },
    mainPath: "Main/Theme.gam",
    version: "0.1.0",
  });
  ok(outcome.ok, outcome.ok ? "" : outcome.message);
  if (!outcome.ok) return;
  const archive = readZip(outcome.value.package.bytes, outcome.value.package.fileName);
  ok(archive.ok, archive.ok ? "" : archive.error.message);
  if (!archive.ok) return;
  const exported = new Map(archive.value.map((file) => [file.path, file.bytes]));
  const basePaths = base.flatMap((definition) => definition.contribute?.().files.map((file) => file.path) ?? []);
  const expectedZip = new Set([...expected, ...basePaths, "Main/Theme.gam", "manifest.json"]);
  for (const stamp of stamps) expectedZip.delete(stamp);
  for (const stamp of stamps) equal(exported.has(stamp), false, `${stamp} is authoring-only and stripped from the ZIP`);
  deepEqual([...exported.keys()].sort(), [...expectedZip].sort(), "the runtime ZIP is exactly the selected playable set plus the base starter and main file");
  for (const path of expectedZip) {
    const owner = catalog.packs.find((candidate) => candidate.manifest.files.some((file) => file.path === path));
    if (owner === undefined) continue;
    const bytes = exported.get(path);
    ok(bytes !== undefined, path);
    if (bytes !== undefined) ok(Buffer.from(bytes).equals(Buffer.from(owner.read(path) ?? new Uint8Array())), `${path} exports exact bytes`);
  }
});


test("the shipped demo theme's installed stamp and atlas place in a scene", async () => {
  const catalog = BUNDLED_CATALOG;
  const host = createMemoryPlatformServices({ files: {} });
  const base = STARTER_DEFINITIONS.filter((definition) => ["start-program", "start-board", "start-character"].includes(definition.id));
  const starters = [...base, packStarter(catalog, "demo-theme-props", { id: "demo-theme-props", excludes: [] })];
  const created = await createNewProject(host.fs, { gameName: "Theme Placement", mainFile: "Theme.gam", starters: starters.map((definition) => definition.id) }, starters);
  ok(created.ok, created.ok ? "" : created.message);
  if (!created.ok) return;
  const stampPath = "Bitmap/library/packs/epic-33-street-props.tkrpack";
  const installedStamp = await host.fs.read(stampPath);
  ok(installedStamp.ok, "the installed street-prop stamp is readable");
  if (!installedStamp.ok) return;
  const stamp = readAssetPack(utf8Decode(installedStamp.value));
  ok(stamp.ok, stamp.ok ? "" : stamp.problems.map((problem) => problem.message).join("; "));
  if (!stamp.ok) return;
  const asset = stamp.assetPack.assets[0];
  ok(asset !== undefined, "the installed stamp carries a placeable asset");
  if (asset === undefined) return;
  const atlasPath = stamp.assetPack.sources[0]!.file;
  const installedAtlas = await host.fs.read(atlasPath);
  ok(installedAtlas.ok, "the installed source atlas is readable");
  if (!installedAtlas.ok) return;
  const scene: Scene = {
    contract: "scene", version: "1.0.0-pre.1", projection: "2d", size: { width: 8, height: 8 }, floors: [{ id: "ground" }],
    placedPacks: [{ instanceId: "theme-stamp", pack: stampPath, asset: asset.id, floor: "ground", x: 4, y: 4 }],
  };
  const lower = await lowerScenePackImages(scene, "Boards/theme.tkrscn", async (path) => path === stampPath ? stamp.assetPack : null, async (path) => path === atlasPath ? installedAtlas.value : null);
  ok(lower.ok, lower.ok ? "" : lower.problems.map((problem) => problem.message).join("; "));
  if (!lower.ok) return;
  equal(lower.images.length, 1, "the installed stamp contributes one placed image");
  equal(lower.outputs.length, 1, "one placed atlas image is written");
  const placed = decodeTexture(lower.outputs[0]!.bytes);
  ok(placed.ok, "the placed image decodes");
});

test("the traditional extras ship separately and stay out of the Demo theme", async () => {
  const catalog = BUNDLED_CATALOG;
  const extras = catalog.packs.find((candidate) => candidate.manifest.id === "traditional-extras");
  ok(extras !== undefined, "the bundled catalog carries the traditional extras pack");
  if (extras === undefined) return;
  const theme = catalog.packs.find((candidate) => candidate.manifest.id === "demo-theme-props");
  ok(theme !== undefined);
  if (theme === undefined) return;
  const extrasPaths = extras.manifest.files.map((file) => file.path);
  deepEqual([...extrasPaths].sort(), [
    "Bitmap/library/packs/traditional-extras.tkrpack",
    "Bitmap/library/props/traditional-extras.png",
    "Notices/traditional-extras.md",
  ], "the extras pack is exactly one stamp, one atlas and its notice");
  ok(!theme.manifest.dependsOn.some((dependency) => dependency.id === "traditional-extras"), "the Demo theme does not depend on the extras");
  const extrasNotice = utf8Decode(extras.read("Notices/traditional-extras.md") ?? new Uint8Array());
  match(extrasNotice, /tile-free objects layer/, "the notice carries the walk-behind layering rule");
  match(extrasNotice, /candidates\/world-props-1\/props\.prompt\.txt/, "the notice names the exact retained prompt");
  match(extrasNotice, /9300fa263f5faf4e3f9f04be8541a1579951680c428e33263f72aa68f7df06d4/, "the notice names the retained pre-split atlas digest");
  ok(!extrasNotice.includes("..."), "no placeholder path is shipped");

  const planned = planContentInstall(catalog, ["demo-theme-props"]);
  ok(planned.ok, planned.ok ? "" : planned.problems.join(" "));
  if (!planned.ok) return;
  const themePaths = planned.plan.files.map((file) => file.path);
  for (const path of extrasPaths) ok(!themePaths.includes(path), `${path} is not installed by the Demo theme`);
  const additions = catalog.packs.find((candidate) => candidate.manifest.id === "world-props-additions")!;
  const additionsStamp = utf8Decode(additions.read("Bitmap/library/packs/world-props-additions.tkrpack") ?? new Uint8Array());
  ok(!/id: (stone-well|wooden-cart)\b/.test(additionsStamp), "the Demo-installed additions stamp no longer carries the well or cart");
  ok(/id: market-stall\b/.test(additionsStamp), "the modern additions remain");

  const alone = planContentInstall(catalog, ["traditional-extras"]);
  ok(alone.ok, alone.ok ? "" : alone.problems.join(" "));
  if (!alone.ok) return;
  deepEqual(alone.plan.files.map((file) => file.path).sort(), [...extrasPaths].sort(), "the extras install on their own with only their own files");
  const verified = await verifyContentInstall(alone.plan);
  ok(verified.ok, verified.ok ? "" : verified.message);

  const stampPath = "Bitmap/library/packs/traditional-extras.tkrpack";
  const stamp = readAssetPack(utf8Decode(extras.read(stampPath) ?? new Uint8Array()));
  ok(stamp.ok, stamp.ok ? "" : stamp.problems.map((problem) => problem.message).join("; "));
  if (!stamp.ok) return;
  deepEqual(stamp.assetPack.assets.map((asset) => asset.id).sort(), ["stone-well", "wooden-cart"]);
  const atlasPath = stamp.assetPack.sources[0]!.file;
  const atlas = extras.read(atlasPath);
  ok(atlas !== undefined);
  if (atlas === undefined) return;
  for (const asset of stamp.assetPack.assets) {
    const scene: Scene = {
      contract: "scene", version: "1.0.0-pre.1", projection: "2d", size: { width: 8, height: 8 }, floors: [{ id: "ground" }],
      placedPacks: [{ instanceId: asset.id, pack: stampPath, asset: asset.id, floor: "ground", x: 4, y: 4 }],
    };
    const lower = await lowerScenePackImages(scene, "Boards/extras.tkrscn", async (path) => path === stampPath ? stamp.assetPack : null, async (path) => path === atlasPath ? atlas : null);
    ok(lower.ok, lower.ok ? "" : lower.problems.map((problem) => problem.message).join("; "));
    if (lower.ok) equal(lower.images.length, 1, `${asset.id} places one image from the extras atlas`);
  }
});

test("start.gameOverPrg validates, propagates into the created main file, and leaves Blank empty", async () => {
  const missing = parsePackManifest(manifest({ start: { ...OPENING.manifest.start, gameOverPrg: "missing-gameover.prg" } }));
  equal(missing.ok, false);
  if (!missing.ok) match(missing.problems.join(" "), /start\.gameOverPrg.*not a Prg file/);

  const stripped = parsePackManifest(manifest({ start: { ...OPENING.manifest.start, gameOverPrg: "test.spec.prg" } }));
  equal(stripped.ok, false);
  if (!stripped.ok) match(stripped.problems.join(" "), /start\.gameOverPrg.*exporter strips/);

  const baseFiles: Record<string, Uint8Array> = Object.fromEntries(OPENING.manifest.files.map((file) => [file.path, OPENING.read(file.path)!]));
  const gameOverBytes = utf8Encode("// defeat\nreset()\n");
  baseFiles["Prg/game-over.prg"] = gameOverBytes;
  const extendedManifest = manifest({
    files: [
      ...OPENING.manifest.files.filter((file) => file.path !== "Prg/game-over.prg"),
      { path: "Prg/game-over.prg", bytes: gameOverBytes.byteLength, sha256: createHash("sha256").update(gameOverBytes).digest("hex"), purpose: "defeat handler", source: OPENING.manifest.sources[0]!.id },
    ].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
    start: { ...OPENING.manifest.start, gameOverPrg: "game-over.prg" },
  });
  const demoPack = pack("basic-demo-opening", extendedManifest, baseFiles);
  const catalog: ContentCatalog = { release: "test", packs: [demoPack] };
  const starter = packStarter(catalog, "basic-demo-opening", { id: "demo", excludes: [] });
  equal(starter.unavailable, null);
  const host = createMemoryPlatformServices({ files: {} });
  const created = await createNewProject(host.fs, { gameName: "Demo", mainFile: "Demo.gam", starters: ["demo"] }, [starter]);
  ok(created.ok, created.ok ? "" : created.message);
  if (created.ok) {
    const main = readMainFile(new BinaryReader(host.bytesOf(created.mainPath)!, created.mainPath));
    ok(main.ok);
    if (main.ok) equal(main.value.gameOverPrg, "game-over.prg");
  }

  const blankHost = createMemoryPlatformServices({ files: {} });
  const blank = await createNewProject(blankHost.fs, { gameName: "Blank", mainFile: "Blank.gam", starters: [] }, [starter]);
  ok(blank.ok);
  if (blank.ok) {
    const main = readMainFile(new BinaryReader(blankHost.bytesOf(blank.mainPath)!, blank.mainPath));
    ok(main.ok);
    if (main.ok) equal(main.value.gameOverPrg, "");
  }
});

test("a Demo can set the whole package list, which a new project's main file takes in order (#5438)", () => {
  const start = { ...OPENING.manifest.start, packagePlugins: ["stock_battle", "stock_menu", "game_menu"] };
  const parsed = parsePackManifest(manifest({ start }));
  ok(parsed.ok);
  if (!parsed.ok) return;
  deepEqual(parsed.manifest.start?.packagePlugins, ["stock_battle", "stock_menu", "game_menu"]);
  for (const bad of [["Game Menu"], ["stock_menu", "stock_menu"], "game_menu"]) {
    const refused = parsePackManifest(manifest({ start: { ...start, packagePlugins: bad } }));
    ok(!refused.ok && /start\.packagePlugins/.test(refused.problems.join(" ")), JSON.stringify(bad));
  }
  const planned = planNewProject(
    { gameName: "Phone", mainFile: "Phone.gam", starters: ["own-menu"] },
    [{ id: "own-menu", label: "Own menu", description: "", writes: "", provenance: "", unavailable: null, contribute: () => ({ files: [], main: { packagePlugins: parsed.manifest.start!.packagePlugins! } }) }],
  );
  ok(planned.ok);
  if (!planned.ok) return;
  const file = planned.plan.files.find((entry) => entry.path === "Main/Phone.gam")!;
  const main = readMainFile(new BinaryReader(file.bytes, file.path));
  ok(main.ok);
  if (main.ok) deepEqual(main.value.packagePlugins, ["stock_battle", "stock_menu", "game_menu"]);
});
