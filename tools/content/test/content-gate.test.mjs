// #4579: both distribution builds run the same production gate before branching, and stale metadata fails it. The stale
// case points the check-only probe at an isolated fixture root, so the live checkout is never mutated.
import { test } from "node:test";
import { equal, ok } from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { assertContentCurrent } from "../gate.mjs";
import { validateSelections } from "../generate.mjs";

const repo = resolve(".");
const builds = ["tools/browser/build.mjs", "tools/desktop/build.mjs"];

function run(script, args) {
  return spawnSync(process.execPath, [resolve(repo, script), ...args], { cwd: repo, encoding: "utf8" });
}

test("both distribution builds accept current metadata and keep no obsolete gate call", () => {
  for (const script of builds) {
    const result = run(script, ["--check-content"]);
    equal(result.status, 0, `${script}: ${result.stderr}`);
    ok(result.stdout.includes("content: current"), script);
  }
});

test("both builds fail with actionable text when the gate sees stale metadata in an isolated fixture", () => {
  const root = mkdtempSync(join(tmpdir(), "tkr-content-stale-"));
  cpSync(join(repo, "content"), join(root, "content"), { recursive: true });
  mkdirSync(join(root, "packages", "editor-model", "src"), { recursive: true });
  copyFileSync(join(repo, "packages", "editor-model", "src", "bundled-content.generated.ts"), join(root, "packages", "editor-model", "src", "bundled-content.generated.ts"));
  const catalog = join(root, "content", "catalog.json");
  const stale = JSON.parse(readFileSync(catalog, "utf8"));
  stale.release = "stale-release";
  writeFileSync(catalog, `${JSON.stringify(stale, null, 2)}\n`);
  for (const script of builds) {
    const result = run(script, ["--check-content", "--gate-root", root]);
    equal(result.status, 1, `${script}: ${result.stderr}`);
    ok(/generated content is out of date/.test(result.stderr), `${script} names the problem`);
    ok(/node tools\/content\/generate\.mjs/.test(result.stderr), `${script} names the fix`);
    ok(/content[\\/]catalog\.json/.test(result.stderr), `${script} names the stale file`);
  }
  ok(readsCurrent(repo));
  function readsCurrent(dir) { try { assertContentCurrent(dir, "control"); return true; } catch { return false; } }
});

test("a symlinked pack manifest is refused before reading", () => {
  const root = mkdtempSync(join(tmpdir(), "tkr-content-link-"));
  const pack = join(root, "content", "demo", "linked");
  mkdirSync(join(pack, "files"), { recursive: true });
  writeFileSync(join(root, "outside.json"), "{}");
  symlinkSync(join(root, "outside.json"), join(pack, "pack.json"));
  const result = spawnSync(process.execPath, [join(repo, "tools", "content", "generate.mjs"), "--check", "--root", root], { encoding: "utf8" });
  equal(result.status, 1);
  ok(/refusing symlinked pack path component/.test(result.stderr), result.stderr);
});

test("the content gate rejects a freshly generated catalog with an invalid theme selection", () => {
  const root = mkdtempSync(join(tmpdir(), "tkr-content-selection-"));
  cpSync(join(repo, "content"), join(root, "content"), { recursive: true });
  mkdirSync(join(root, "packages", "editor-model", "src"), { recursive: true });
  copyFileSync(join(repo, "packages", "editor-model", "src", "bundled-content.generated.ts"), join(root, "packages", "editor-model", "src", "bundled-content.generated.ts"));
  const opening = JSON.parse(readFileSync(join(root, "content", "basic-demo", "opening", "pack.json"), "utf8"));
  const themeDir = join(root, "content", "theme", "broken-selection");
  mkdirSync(join(themeDir, "files", "Notices"), { recursive: true });
  const notice = Buffer.from("# broken-selection\n");
  const noticePath = "Notices/broken-selection.md";
  writeFileSync(join(themeDir, "files", ...noticePath.split("/")), notice);
  const manifest = {
    schema: "tkr.content-pack",
    schemaVersion: 1,
    id: "broken-selection",
    version: "0.0.1",
    kind: "theme",
    title: "Broken selection",
    summary: "A fresh theme whose selection names a file the dependency does not have.",
    dependsOn: [{ id: opening.id, version: opening.version }],
    compatibility: { tileSize: null, actorCell: null, view: null, notes: "" },
    licences: opening.licences,
    sources: opening.sources,
    files: [{ path: noticePath, bytes: notice.byteLength, sha256: createHash("sha256").update(notice).digest("hex"), purpose: "notice", source: opening.sources[0].id }],
    selection: { [opening.id]: ["Prg/missing.prg"] },
  };
  writeFileSync(join(themeDir, "pack.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  const result = spawnSync(process.execPath, [join(repo, "tools", "content", "generate.mjs"), "--check", "--root", root], { encoding: "utf8" });
  equal(result.status, 1, result.stderr);
  ok(/broken-selection selection is invalid/.test(result.stderr), result.stderr);
  ok(/Prg\/missing\.prg/.test(result.stderr), result.stderr);
});

test("generator validates every catalog entry, including a broken non-theme pack", () => {
  const validClip = new Uint8Array(readFileSync(join(repo, "content", "basic-demo", "opening", "files", "Misc", "characters", "hero", "walk-east.anm")));
  const brokenClip = validClip.slice(0, 16);
  const encode = (bytes) => ({ bytes: bytes.byteLength, sha256: createHash("sha256").update(bytes).digest("hex") });
  const notice = Buffer.from("# notice\n");
  const pack = (id, kind, dependsOn, files, selection) => ({
    manifest: {
      schema: "tkr.content-pack", schemaVersion: 1, id, version: "1.0.0", kind,
      title: id, summary: id, dependsOn,
      compatibility: { tileSize: null, actorCell: null, view: null, notes: "" },
      licences: [{ id: "mit", spdx: "MIT", statement: "MIT" }],
      sources: [{ id: "authored", method: "manual", tool: null, terms: null, inputs: [], modifications: "none", licence: "mit" }],
      files: Object.entries(files).map(([path, bytes]) => ({ path, ...encode(bytes), purpose: "test", source: "authored" })),
      ...(selection === undefined ? {} : { selection }),
    },
    files: new Map(Object.entries(files)),
  });
  const frames = {};
  for (const name of ["east-01.png", "east-02.png", "east-03.png", "east-04.png"]) frames[`Bitmap/characters/hero/${name}`] = new Uint8Array(readFileSync(join(repo, "content", "basic-demo", "opening", "files", "Bitmap", "characters", "hero", name)));
  const selected = pack("aaa", "library", [], { "Misc/shared.anm": validClip, ...frames, "Notices/aaa.md": notice }, undefined);
  const unselected = pack("zzz", "library", [], { "Misc/shared.anm": brokenClip, "Notices/zzz.md": notice }, undefined);
  const selection = ["Misc/shared.anm", ...Object.keys(frames)];
  const theme = pack("generator-theme", "theme", [{ id: "aaa", version: "1.0.0" }], { "Bitmap/theme/generator.png": Buffer.from("theme"), "Notices/generator-theme.md": notice }, { aaa: selection });
  let message = "";
  try { validateSelections([selected, unselected, theme]); } catch (error) { message = error instanceof Error ? error.message : String(error); }
  ok(/zzz[\s\S]*Misc\/shared\.anm/.test(message), `the broken root must be named with its path: ${message}`);

  // Two independently valid packs share an animation path but reference different frames. A global path map would
  // check aaa against zzz's north clip and reject the valid east selection; the planned supplier read must pass.
  const northClip = new Uint8Array(readFileSync(join(repo, "content", "basic-demo", "opening", "files", "Misc", "characters", "hero", "walk-north.anm")));
  const northFrames = {};
  for (const name of ["north-01.png", "north-02.png", "north-03.png", "north-04.png"]) northFrames[`Bitmap/characters/hero/${name}`] = new Uint8Array(readFileSync(join(repo, "content", "basic-demo", "opening", "files", "Bitmap", "characters", "hero", name)));
  const eastValid = pack("aaa", "library", [], { "Misc/shared.anm": validClip, ...frames, "Notices/aaa.md": notice }, undefined);
  const northValid = pack("zzz", "library", [], { "Misc/shared.anm": northClip, ...northFrames, "Notices/zzz.md": notice }, undefined);
  let successMessage = "";
  try { validateSelections([eastValid, northValid]); } catch (error) { successMessage = error instanceof Error ? error.message : String(error); }
  ok(successMessage === "", `two valid suppliers at one path must both pass: ${successMessage}`);
});
