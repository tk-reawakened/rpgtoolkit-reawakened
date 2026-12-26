// The generator's validator is the editor model's current source and carries no generated content, so a standalone gate
// can neither check against an older build nor crash on a generated bundle the current validator rejects.
import { test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const repo = resolve(".");
const generator = join(repo, "tools", "content", "generate.mjs");
const scratch = mkdtempSync(join(tmpdir(), "tkr-content-validator-"));

// Records every resolved module and fails the process the moment the generated bundle or the editor model's build is
// resolved: a failing control run proves the guard can fire.
const hook = join(scratch, "hook.mjs");
writeFileSync(hook, `
import { registerHooks } from "node:module";
import { appendFileSync } from "node:fs";
registerHooks({
  resolve(specifier, context, nextResolve) {
    const resolved = nextResolve(specifier, context);
    appendFileSync(process.env.HOOK_LOG, resolved.url + "\\n");
    if (/bundled-content/.test(resolved.url)) throw new Error("the generated content bundle was loaded: " + resolved.url);
    if (/packages\\/editor-model\\/dist\\//.test(resolved.url)) throw new Error("the editor-model build was loaded: " + resolved.url);
    return resolved;
  },
});
`);

function guarded(args, log) {
  return spawnSync(process.execPath, ["--import", pathToFileURL(hook).href, ...args], { cwd: repo, encoding: "utf8", env: { ...process.env, HOOK_LOG: log } });
}

test("the generator validates with the model's own source and loads neither the generated bundle nor the model build", () => {
  const log = join(scratch, "check.log");
  const run = guarded([generator, "--check"], log);
  equal(run.status, 0, run.stderr);
  const urls = readFileSync(log, "utf8").split("\n");
  ok(urls.some((url) => url.endsWith("/packages/editor-model/src/content-pack.ts")), "the validator is loaded from source");
});

test("control: importing the model's package index does trip the guard", () => {
  const run = guarded(["--input-type=module", "-e", 'await import("@tk-reawakened/editor-model")'], join(scratch, "control.log"));
  ok(run.status !== 0 && /generated content bundle was loaded|editor-model build was loaded/.test(run.stderr), run.stderr);
});

test("the validator's source import closure never reaches generated content", () => {
  const seen = new Set();
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(/^(?:import|export)(?!\s+type\b)[^;]*?from\s+["'](\.[^"']+)["']/gms)) walk(resolve(dirname(file), match[1]));
  };
  walk(join(repo, "packages", "editor-model", "src", "content-pack.ts"));
  const names = [...seen].map((file) => file.slice(file.lastIndexOf("/") + 1));
  ok(names.length > 1, "the walk followed the imports");
  deepEqual(names.filter((name) => /bundled-content/.test(name)), []);
});

test("the generator replaces an intentionally invalid generated bundle once the packs are authoritative", () => {
  const root = mkdtempSync(join(scratch, "repair-"));
  cpSync(join(repo, "content"), join(root, "content"), { recursive: true });
  const module = join(root, "packages", "editor-model", "src", "bundled-content.generated.ts");
  mkdirSync(dirname(module), { recursive: true });
  // A bundle whose embedded manifest no validator accepts, standing in for one the current schema rejects.
  writeFileSync(module, 'export const BUNDLED_RELEASE = "stale";\nexport const BUNDLED_PACKS = [{ manifest: "{ not a manifest", files: {} }];\n');
  const before = spawnSync(process.execPath, [generator, "--check", "--root", root], { cwd: repo, encoding: "utf8" });
  equal(before.status, 1, "the invalid bundle is reported as out of date");
  const write = guarded([generator, "--root", root], join(scratch, "repair.log"));
  equal(write.status, 0, write.stderr);
  equal(readFileSync(module, "utf8"), readFileSync(join(repo, "packages", "editor-model", "src", "bundled-content.generated.ts"), "utf8"));
  const after = spawnSync(process.execPath, [generator, "--check", "--root", root], { cwd: repo, encoding: "utf8" });
  equal(after.status, 0, after.stderr);
});

// The rebuild script in a scratch tree whose hashed inputs exist, with every tool it runs replaced by a stub that logs its
// name, so a step that runs too early is visible in the order log instead of hiding behind a missing input. No stub body
// contains a path: the log files and helpers reach them through environment variables, so any legal directory name
// (spaces, `$`, backticks) is data and never shell text. The checksum is Node's, not a platform tool that may be off PATH.
const SHA_HELPER = `import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
const hex = (bytes) => createHash("sha256").update(bytes).digest("hex");
const files = process.argv.slice(2);
if (files.length === 0) process.stdout.write(hex(readFileSync(0)) + "  -\\n");
else for (const file of files) process.stdout.write(hex(readFileSync(file)) + "  " + file + "\\n");
`;

function rebuild(pnpmExit, prefix = "rebuild-") {
  const root = mkdtempSync(join(scratch, prefix));
  const dir = join(root, "media", "basic-demo", "workbench", "people-creatures");
  mkdirSync(join(dir, "atlases"), { recursive: true });
  cpSync(join(repo, "media", "basic-demo", "workbench", "people-creatures", "rebuild-reviewed-archive.sh"), join(dir, "rebuild-reviewed-archive.sh"));
  for (const file of ["Bitmap/a.png", "Misc/b.txt", "Chrs/c.chr", "Enemy/d.ene", "SpcMove/e.spc", "manifests/people-creatures.json", "Notices/people-creatures.md", "workbench/people-creatures/atlases/e.png"]) {
    mkdirSync(dirname(join(root, "media", "basic-demo", file)), { recursive: true });
    writeFileSync(join(root, "media", "basic-demo", file), file);
  }
  const bin = join(root, "bin");
  const order = join(root, "order.log");
  const hashed = join(root, "hash.log");
  const helper = join(root, "sha256.mjs");
  mkdirSync(bin);
  writeFileSync(helper, SHA_HELPER);
  const stub = (name, body = "") => writeFileSync(join(bin, name), `#!/bin/sh\necho ${name} >> "$TKR_ORDER_LOG"\n${body}`, { mode: 0o755 });
  stub("pnpm", `exit ${pnpmExit}\n`);
  stub("python3");
  stub("node");
  // Logs separately so the stub, not a real tool, is shown to run; it runs the real Node by its absolute path, converted to a
  // Bash path under Git for Windows (cygpath). The helper stays a native path: it is an argument for Node, not for Bash.
  writeFileSync(join(bin, "sha256sum"), '#!/bin/sh\necho x >> "$TKR_HASH_LOG"\nnode=$(command -v cygpath >/dev/null 2>&1 && cygpath -u "$TKR_REAL_NODE" || printf "%s" "$TKR_REAL_NODE")\nexec "$node" "$TKR_SHA_HELPER" "$@"\n', { mode: 0o755 });
  // The stub directory goes first on PATH inside the shell, after it has started: Git for Windows' Bash reorders the PATH it
  // inherits, which could put a real sha256sum ahead of the stubs. `source` keeps $0 as the script, so its own dirname works.
  const prepend = 'stubs=$(command -v cygpath >/dev/null 2>&1 && cygpath -u "$TKR_STUBS" || printf "%s" "$TKR_STUBS"); PATH="$stubs:$PATH"; source "$0"';
  const env = { ...process.env, TKR_STUBS: bin, TKR_ORDER_LOG: order, TKR_HASH_LOG: hashed, TKR_REAL_NODE: process.execPath, TKR_SHA_HELPER: helper };
  const run = spawnSync("bash", ["-c", prepend, join(dir, "rebuild-reviewed-archive.sh")], { encoding: "utf8", env });
  let steps = [];
  try { steps = readFileSync(order, "utf8").trim().split("\n"); } catch {}
  return { run, steps, hashed: existsSync(hashed) };
}

test("the reviewed-archive rebuild builds core before its first writer", () => {
  const { run, steps, hashed } = rebuild(0);
  equal(run.status, 0, run.stderr);
  deepEqual(steps, ["pnpm", "python3", "python3", "python3", "node", "node", "python3"]);
  ok(hashed, "the hash stub, not a real sha256sum, ran");
  ok(/byte-identical/.test(run.stdout), run.stdout);
});

test("the reviewed-archive rebuild stops before any writer when the core build fails", () => {
  const { run, steps } = rebuild(1);
  equal(run.status, 2, run.stderr);
  ok(/core build failed/.test(run.stderr), run.stderr);
  deepEqual(steps, ["pnpm"], "no writer ran");
});

test("the rebuild test treats a legal directory name with spaces, a dollar sign and a backtick as data", () => {
  const { run, steps, hashed } = rebuild(0, "rebuild `echo hacked` $HOME x ");
  equal(run.status, 0, run.stderr);
  deepEqual(steps, ["pnpm", "python3", "python3", "python3", "node", "node", "python3"]);
  ok(hashed);
});
