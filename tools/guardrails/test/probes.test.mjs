import { test } from "node:test";
import { deepEqual, equal, match } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const ciWorkflow = readFileSync(resolve(root, ".github/workflows/ci.yml"), "utf8");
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

test("G5.1 probe: required gate includes the headless golden job", () => {
  match(ciWorkflow, /^  golden:\n(?:(?!^  [a-z][a-z0-9-]*:)[\s\S])*?^ {6}- run: node packages\/runner-headless\/dist\/cli\.js golden/m);
  match(ciWorkflow, /^  gate:\n(?:(?!^  [a-z][a-z0-9-]*:)[\s\S])*?^ {4}needs: \[[^\]]*\bgolden\b[^\]]*\]/m);
});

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

test("G4.4 probe: unresolved renderer-engine imports are rejected outside renderer paths", async () => {
  await expectRule(probe("renderer-engine-unresolved.txt"), "packages/runner-web/src/__probe__.ts", "no-restricted-imports", /G4\.4/);
  await expectRule(probe("renderer-engine-dynamic.txt"), "packages/runner-web/src/__probe__.ts", "no-restricted-syntax", /G4\.4/);
  await expectRule(probe("renderer-engine-unresolved.txt"), "packages/core/src/__probe__.ts", "no-restricted-imports", /G4\.4/);
  await expectRule(probe("renderer-engine-dynamic.txt"), "packages/core/src/__probe__.ts", "no-restricted-syntax", /G4\.4/);
  await expectRule(probe("renderer-engine-unresolved.txt"), "packages/editor-ui/src/__probe__.ts", "no-restricted-imports", /G4\.4/);
  await expectRule(probe("renderer-engine-dynamic.txt"), "packages/editor-model/src/__probe__.ts", "no-restricted-syntax", /G4\.4/);
});

test("G4.2 probe: renderer cannot import core game state", async () => {
  await expectRule(probe("renderer-game-state.txt"), "packages/render-webgl2/src/__probe__.ts", "no-restricted-imports", /G4\.2/);
});

test("G4.2 probe: renderer cannot keep mutable module-level bindings", async () => {
  await expectRule(probe("renderer-module-state.txt"), "packages/render-webgl2/src/__probe__.ts", "no-restricted-syntax", /G4\.2/);
});

test("positive controls: editor services, test-only Node imports, draw-list inputs, local caches, renderer engines and unrelated missing imports pass", async () => {
  await expectClean('import { createPlatformServices } from "@tk-reawakened/platform-services";\nexport { createPlatformServices };', "packages/editor-ui/src/__probe__.ts");
  await expectClean(probe("editor-node-static.txt"), "packages/editor-ui/test/__probe__.ts");
  await expectClean(probe("editor-node-dynamic.txt"), "packages/editor-model/test/__probe__.ts");
  await expectClean('import type { DrawList } from "@tk-reawakened/core";\nconst cache = new Map<string, number>();\nexport { cache };\nexport type Input = DrawList;', "packages/render-webgl2/src/__probe__.ts");
  await expectClean(probe("renderer-engine-unresolved.txt"), "packages/runner-web/src/render/__probe__.ts");
  await expectClean(probe("renderer-engine-unresolved.txt"), "packages/render-webgl2/src/__probe__.ts");
  await expectClean(probe("unrelated-unresolved.txt"), "packages/runner-web/src/__probe__.ts");
});
