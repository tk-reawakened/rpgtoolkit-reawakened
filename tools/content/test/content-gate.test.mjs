// #4579: both distribution builds run the same production gate before branching, and stale metadata fails it. The stale
// case points the check-only probe at an isolated fixture root, so the live checkout is never mutated.
import { test } from "node:test";
import { equal, ok } from "node:assert/strict";
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { assertContentCurrent } from "../gate.mjs";

const repo = resolve(".");
const builds = ["tools/browser/build.mjs", "tools/desktop/build.mjs"];

function run(script, args) {
  return spawnSync(process.execPath, [resolve(repo, script), ...args], { cwd: repo, encoding: "utf8" });
}

test("both distribution builds accept current metadata and keep no obsolete gate call", () => {
  for (const script of builds) {
    const source = readFileSync(resolve(repo, script), "utf8");
    ok(!/contentGate|spawnSync|TKR_CONTENT_ROOT/.test(source), `${script} has no obsolete or inherited-root gate`);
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
