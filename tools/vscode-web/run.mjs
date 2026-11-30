// Runs the RPGCode debugger, or the control probe, inside VS Code for the Web (#950).
//
//   node tools/vscode-web/run.mjs            the RPGCode debugger scenario (CI)
//   node tools/vscode-web/run.mjs --probe    the control probe extension
//
// `PROBE_FORMAT=cjs|iife` chooses the probe's module format, which is how the harness shows
// that a web extension's `browser` entry must be CommonJS: an IIFE bundle loads with no
// `activate` export, the host never enters it, and `startDebugging` then answers
// "Couldn't find a debug adapter descriptor".
//
// `@vscode/test-web` serves a real VS Code web build with the extension installed and the
// fixture folder mounted, runs the test module in the web extension host, and exits non-zero
// when an assertion fails. The VS Code build is downloaded once into `.vscode-test-web/`.

import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const probe = process.argv.includes("--probe");
const extensionRoot = probe ? undefined : mkdtempSync(join(tmpdir(), "tkr-vscode-web-extension-"));
const extensionPath = probe
  ? join(here, "fixtures", "minimal-extension")
  : join(extensionRoot, "editor");
const testsPath = join(extensionPath, "dist", "web-tests.js");
const rpgcodeExtension = join(root, "extensions", "rpgcode");
const editorExtension = join(root, "extensions", "editor");
const fixturePath = join(root, "packages", "dap", "test", "fixtures", "probe");

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit", ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed with exit code ${result.status}`);
}

const fixtureRoot = mkdtempSync(join(tmpdir(), "tkr-vscode-web-"));
const fixtureCopy = join(fixtureRoot, "probe");
try {
  if (!probe && !existsSync(join(rpgcodeExtension, "package.json"))) throw new Error(`${rpgcodeExtension} has no package.json`);
  if (!existsSync(join(fixturePath, "Prg", "probe.prg"))) throw new Error(`${fixturePath} is not the 10.10 fixture`);
  if (!probe) {
    run(process.execPath, [join(rpgcodeExtension, "build.mjs")]);
    run(process.execPath, [join(root, "packages", "host-vscode", "build.mjs")]);
    run(process.execPath, [join(editorExtension, "build.mjs")]);
    cpSync(editorExtension, extensionPath, { recursive: true });
  } else if (!existsSync(join(extensionPath, "package.json"))) {
    throw new Error(`${extensionPath} has no package.json`);
  }
  run(process.execPath, [join(here, "build.mjs")], {
    env: {
      ...process.env,
      VSCODE_WEB_TEST_EXTENSION_PATH: extensionPath,
      VSCODE_WEB_AUDIO_PROOF: probe ? "false" : "true",
    },
  });

  const { runTests } = await import("@vscode/test-web");
  // Scenarios write files and settings; keep their workspace separate from committed fixtures.
  cpSync(fixturePath, fixtureCopy, { recursive: true });
  await runTests({
    browserType: "chromium",
    quality: "stable",
    headless: true,
    extensionDevelopmentPath: extensionPath,
    ...(probe ? {} : { extensionPaths: [rpgcodeExtension] }),
    extensionTestsPath: testsPath,
    folderPath: fixtureCopy,
    port: Number(process.env.VSCODE_WEB_PORT ?? "3111"),
    testRunnerDataDir: join(root, ".vscode-test-web"),
    verbose: process.env.VSCODE_WEB_VERBOSE === "true",
  });
  console.log(probe ? "vscode-web: the control probe passed" : "vscode-web: the debugger scenario passed in VS Code for the Web");
} catch (error) {
  console.error(probe ? "vscode-web: the control probe failed" : "vscode-web: the debugger scenario failed");
  console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
  const log = join(root, ".vscode-test-web", "log.txt");
  if (existsSync(log)) console.error(readFileSync(log, "utf8"));
  process.exitCode = 1;
} finally {
  try { rmSync(fixtureRoot, { recursive: true, force: true }); }
  catch (error) { console.error("vscode-web: temporary fixture cleanup failed", error); process.exitCode = 1; }
  if (extensionRoot !== undefined) {
    try { rmSync(extensionRoot, { recursive: true, force: true }); }
    catch (error) { console.error("vscode-web: temporary extension cleanup failed", error); process.exitCode = 1; }
  }
}
