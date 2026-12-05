// #4579: the production gate is the same call both distribution builds run before they branch into --check-content or a
// real build. Stale metadata in this checkout must fail both; the current checkout must pass. Each case spawns the real
// generator, so this is an integration check rather than a sub-second unit test.
import { test } from "node:test";
import { equal, ok } from "node:assert/strict";
import { copyFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const repo = resolve(".");
const builds = ["tools/browser/build.mjs", "tools/desktop/build.mjs"];
const catalog = join(repo, "content", "catalog.json");

function run(script) {
  return spawnSync(process.execPath, [resolve(repo, script), "--check-content"], { cwd: repo, encoding: "utf8" });
}

test("both distribution builds accept the current generated metadata", () => {
  for (const script of builds) {
    const result = run(script);
    equal(result.status, 0, `${script}: ${result.stderr}`);
    ok(result.stdout.includes("content: current"), script);
  }
});

test("both distribution builds refuse stale metadata with an actionable message", () => {
  const original = readFileSync(catalog, "utf8");
  const backup = `${tmpdir()}/tkr-catalog-${process.pid}.json`;
  copyFileSync(catalog, backup);
  try {
    const stale = JSON.parse(original);
    stale.release = "stale-release";
    writeFileSync(catalog, `${JSON.stringify(stale, null, 2)}\n`);
    for (const script of builds) {
      const result = run(script);
      equal(result.status, 1, `${script}: ${result.stderr}`);
      ok(/generated content is out of date/.test(result.stderr), `${script} names the problem`);
      ok(/node tools\/content\/generate\.mjs/.test(result.stderr), `${script} names the fix`);
    }
  } finally {
    writeFileSync(catalog, original);
    rmSync(backup, { force: true });
  }
});
