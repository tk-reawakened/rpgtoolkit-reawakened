// #4579: both distribution build paths gate on the exact generated content, and stale metadata fails actionably.
// These spawn the real generator, so each case is an integration check rather than a sub-second unit test.
import { test } from "node:test";
import { equal, ok } from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const repo = resolve(".");
const builds = ["tools/browser/build.mjs", "tools/desktop/build.mjs"];

function runBuild(script, contentRoot) {
  return spawnSync(process.execPath, [resolve(repo, script), "--check-content"], { cwd: repo, env: { ...process.env, TKR_CONTENT_ROOT: contentRoot }, encoding: "utf8" });
}

test("both distribution builds accept the current generated metadata", () => {
  for (const script of builds) {
    const run = runBuild(script, repo);
    equal(run.status, 0, `${script}: ${run.stderr}`);
    ok(run.stdout.includes("content: current"), script);
  }
});

test("both distribution builds refuse stale metadata with an actionable message", () => {
  const root = mkdtempSync(join(tmpdir(), "tkr-content-stale-"));
  cpSync(join(repo, "content"), join(root, "content"), { recursive: true });
  mkdirSync(join(root, "packages", "editor-model", "src"), { recursive: true });
  cpSync(join(repo, "packages", "editor-model", "src", "bundled-content.generated.ts"), join(root, "packages", "editor-model", "src", "bundled-content.generated.ts"));
  const catalogPath = join(root, "content", "catalog.json");
  const catalog = JSON.parse(readFileSync(catalogPath, "utf8"));
  catalog.release = "stale-release";
  writeFileSync(catalogPath, `${JSON.stringify(catalog, null, 2)}\n`);
  for (const script of builds) {
    const run = runBuild(script, root);
    equal(run.status, 1, `${script}: ${run.stderr}`);
    ok(/generated content is out of date/.test(run.stderr), `${script} names the problem`);
    ok(/node tools\/content\/generate\.mjs/.test(run.stderr), `${script} names the fix`);
  }
});
