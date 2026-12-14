import { test } from "node:test";
import { deepEqual, equal, match } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import ts from "typescript";
import { parse } from "yaml";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const eslint = new ESLint({ cwd: root });
const probe = (name) => readFileSync(resolve(root, "tools/guardrails/probes", name), "utf8");

async function lint(code, sourcePath) {
  const [result] = await eslint.lintText(code, { filePath: resolve(root, sourcePath) });
  return result.messages;
}

async function expectRule(code, sourcePath, ruleId, message) {
  const messages = await lint(code, sourcePath);
  const finding = messages.find((item) => item.ruleId === ruleId);
  equal(finding?.ruleId, ruleId, JSON.stringify(messages));
  if (message) match(finding.message, message);
}

async function expectClean(code, sourcePath) {
  const messages = await lint(code, sourcePath);
  deepEqual(messages, []);
}

test("G2.4 probe: editor UI rejects static Node built-ins by rule name", async () => {
  await expectRule(probe("editor-node-static.txt"), "packages/editor-ui/src/__probe__.ts", "no-restricted-imports", /G2\.4/);
});

test("G2.4 probe: editor model rejects dynamic Node built-ins by rule name", async () => {
  await expectRule(probe("editor-node-dynamic.txt"), "packages/editor-model/src/__probe__.ts", "no-restricted-syntax", /G2\.4/);
});

test("G2.4 probe: editor rejects static and dynamic host-package imports by rule name", async () => {
  await expectRule(probe("editor-host-static.txt"), "packages/editor-ui/src/__probe__.ts", "no-restricted-imports", /G2\.4/);
  await expectRule(probe("editor-host-dynamic.txt"), "packages/editor-model/src/__probe__.ts", "no-restricted-syntax", /G2\.4/);
});
test("G5.1 workflow probe: required gate includes the golden job and permitted classifier defer", () => {
  const workflow = parse(readFileSync(resolve(root, ".github/workflows/ci.yml"), "utf8"));
  const needs = workflow.jobs.gate.needs;
  equal(Array.isArray(needs), true);
  equal(needs.filter((job) => job === "golden").length, 1, "gate must depend on the exact golden job name");
  const golden = workflow.jobs.golden;
  equal(golden.if, "${{ !cancelled() }}", "the golden job itself must report unless the workflow is cancelled");
  equal(golden["continue-on-error"], undefined, "the golden job must remain blocking");
  const run = golden.steps.find((step) => step.run === "node packages/runner-headless/dist/cli.js golden");
  equal(run !== undefined, true, "the golden job must invoke the headless golden suite");
  equal(
    run.if,
    "needs.changes.result != 'success' || needs.changes.outputs.full != 'false'",
    "ADR 0016 may defer this step only for a successful inert/proven classifier verdict",
  );
  equal(run["continue-on-error"], undefined, "golden CLI failure must remain blocking");
  const gate = workflow.jobs.gate;
  equal(gate.if, "${{ always() }}", "the required gate must report upstream failures");
  equal(gate["continue-on-error"], undefined, "the gate must not suppress its verdict");
  const verdict = gate.steps.find((step) => step.name === "Required jobs and classifier verdict");
  equal(verdict !== undefined, true, "gate must retain its required-jobs verdict");
  equal(verdict.if, "${{ always() }}", "the verdict step must run after upstream failures");
  equal(verdict["continue-on-error"], undefined, "the verdict itself must remain blocking");
  equal(
    verdict.env.RESULTS,
    "${{ join(needs.*.result, ' ') }}",
    "the verdict must inspect every required job result",
  );
});

test("G2.1 probe: the core tsconfig compiler options reject a DOM global", () => {
  const configPath = resolve(root, "packages/core/tsconfig.json");
  const parsed = ts.getParsedCommandLineOfConfigFile(configPath, {}, ts.sys);
  equal(parsed !== undefined, true, "core tsconfig and its extended options must parse");
  equal(parsed.errors.length, 0, "core tsconfig must have no parse errors");
  const probePath = resolve(root, "packages/core/src/__guardrail_dom_probe__.ts");
  const host = ts.createCompilerHost(parsed.options);
  const originalFileExists = host.fileExists.bind(host);
  const originalGetSourceFile = host.getSourceFile.bind(host);
  host.fileExists = (fileName) => resolve(fileName) === probePath || originalFileExists(fileName);
  host.getSourceFile = (fileName, languageVersion, onError, shouldCreateNewSourceFile) =>
    resolve(fileName) === probePath
      ? ts.createSourceFile(fileName, "export const hostWindow = window; export const hostProcess = process;", languageVersion, true)
      : originalGetSourceFile(fileName, languageVersion, onError, shouldCreateNewSourceFile);
  const program = ts.createProgram([probePath], parsed.options, host);
  const diagnostics = ts.getPreEmitDiagnostics(program).filter((item) => item.file?.fileName === probePath);
  equal(
    diagnostics.some((item) => item.code === 2304 && ts.flattenDiagnosticMessageText(item.messageText, " ").includes("window")),
    true,
    "the core compiler configuration must reject window without DOM types",
  );
  equal(
    diagnostics.some((item) => item.code === 2591 && ts.flattenDiagnosticMessageText(item.messageText, " ").includes("process")),
    true,
    "the core compiler configuration must reject process without Node types",
  );
});

test("G2.4 Node matchers reject the explicit namespace and exact bare built-ins", async () => {
  await expectRule('import "node:test";', "packages/editor-ui/src/__probe__.ts", "no-restricted-imports", /G2\.4/);
  await expectRule('const fs = import("node:sqlite");', "packages/editor-ui/src/__probe__.ts", "no-restricted-syntax", /G2\.4/);
  await expectRule('const fs = import("fs/promises");', "packages/editor-model/src/__probe__.ts", "no-restricted-syntax", /G2\.4/);
  await expectRule('const mystery = import("node:unknown");', "packages/editor-model/src/__probe__.ts", "no-restricted-syntax", /G2\.4/);
  await expectClean('const util = import("util.tools");', "packages/editor-ui/src/__probe__.ts");
  await expectClean('const mystery = import("mystery:unknown");', "packages/editor-model/src/__probe__.ts");
});

test("G2.4 host import prohibition covers package test files", async () => {
  await expectRule('import "vscode";', "packages/editor-ui/test/__probe__.ts", "no-restricted-imports", /G2\.4/);
  await expectRule('const host = import("electron/main");', "packages/editor-model/test/__probe__.ts", "no-restricted-syntax", /G2\.4/);
});


test("G4.4 probe: unresolved renderer-engine imports are rejected outside runner render paths", async () => {
  await expectRule(probe("renderer-engine-unresolved.txt"), "packages/runner-web/src/__probe__.ts", "no-restricted-imports", /G4\.4/);
  await expectRule(probe("renderer-engine-dynamic.txt"), "packages/runner-web/src/__probe__.ts", "no-restricted-syntax", /G4\.4/);
  await expectRule(probe("renderer-engine-unresolved.txt"), "packages/render-webgl2/src/__probe__.ts", "no-restricted-imports", /G4\.4/);
  await expectRule(probe("renderer-engine-dynamic.txt"), "packages/render-webgl2/src/__probe__.ts", "no-restricted-syntax", /G4\.4/);
  await expectRule(probe("renderer-engine-unresolved.txt"), "packages/core/src/__probe__.ts", "no-restricted-imports", /G4\.4/);
  await expectRule(probe("renderer-engine-dynamic.txt"), "packages/core/src/__probe__.ts", "no-restricted-syntax", /G4\.4/);
  await expectRule(probe("renderer-engine-unresolved.txt"), "packages/editor-ui/src/__probe__.ts", "no-restricted-imports", /G4\.4/);
  await expectRule(probe("renderer-engine-dynamic.txt"), "packages/editor-model/src/__probe__.ts", "no-restricted-syntax", /G4\.4/);
  await expectRule('import engine from "phaser"; export { engine };', "packages/editor-ui/test/__probe__.ts", "no-restricted-imports", /G4\.4/);
  await expectRule('const engine = import("phaser"); export { engine };', "packages/runner-web/test/__probe__.ts", "no-restricted-syntax", /G4\.4/);
  await expectRule('import engine from "phaser"; export { engine };', "packages/render-webgl2/test/__probe__.ts", "no-restricted-imports", /G4\.4/);
});

test("G4.4 exact matcher leaves similarly prefixed modules alone", async () => {
  await expectClean('import engine from "phaser-helper"; export { engine };', "packages/render-webgl2/src/__probe__.ts");
  await expectClean('const engine = import("phaser-helper"); export { engine };', "packages/render-webgl2/src/__probe__.ts");
});

test("G4.2 probe: renderer cannot import each core engine-state type", async () => {
  await expectRule(probe("renderer-game-state.txt"), "packages/render-webgl2/src/__probe__.ts", "no-restricted-imports", /G4\.2/);
  await expectRule('import type { TickReport } from "@tk-reawakened/core";', "packages/render-webgl2/src/__probe__.ts", "no-restricted-imports", /G4\.2/);
  await expectRule('type Model = import("@tk-reawakened/core").TickReport;', "packages/render-webgl2/src/__probe__.ts", "no-restricted-syntax", /G4\.2/);
});

test("G4.2 probe: renderer cannot keep mutable module-level bindings", async () => {
  await expectRule(probe("renderer-module-state.txt"), "packages/render-webgl2/src/__probe__.ts", "no-restricted-syntax", /G4\.2/);
  await expectRule("export let game = {};", "packages/render-webgl2/src/__probe__.ts", "no-restricted-syntax", /G4\.2/);
  await expectRule("if (true) { var game = {}; } export { game };", "packages/render-webgl2/src/__probe__.ts", "guardrails/no-renderer-module-var", /G4\.2/);
  await expectRule("for (var i = 0; i < 1; i += 1) {} export { i };", "packages/render-webgl2/src/__probe__.ts", "guardrails/no-renderer-module-var", /G4\.2/);
  await expectClean("function local() { var counter = 0; return counter; }", "packages/render-webgl2/src/__probe__.ts");
});

test("positive controls: editor services, test-only Node imports, draw-list inputs, local caches, renderer engines and unrelated missing imports pass", async () => {
  await expectClean('import { createPlatformServices } from "@tk-reawakened/platform-services";\nexport { createPlatformServices };', "packages/editor-ui/src/__probe__.ts");
  await expectClean(probe("editor-node-static.txt"), "packages/editor-ui/test/__probe__.ts");
  await expectClean(probe("editor-node-dynamic.txt"), "packages/editor-model/test/__probe__.ts");
  await expectClean('import type { DrawList } from "@tk-reawakened/core";\nconst cache = new Map<string, number>();\nexport { cache };\nexport type Input = DrawList;', "packages/render-webgl2/src/__probe__.ts");
  await expectClean(probe("renderer-engine-unresolved.txt"), "packages/runner-web/src/render/__probe__.ts");
  await expectClean(probe("unrelated-unresolved.txt"), "packages/runner-web/src/__probe__.ts");
});
