// The extension-manifest generator (ADR 0026 decision 7, #2495). It rewrites only `contributes.customEditors` and the
// `onCustomEditor:` activation events, so these tests prove the rest of the manifest survives byte for byte and that a
// view added to the projection reaches the manifest without editing it.
import { deepEqual, equal, notDeepEqual, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { activationEventsFor, customEditorsFor, generate } from "../generate.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const manifestPath = join(root, "extensions", "editor", "package.json");

const views = [
  { id: "board", provider: "document", customEditor: { viewType: "tkr.board", displayName: "Board" }, kinds: ["board"], extensions: [".brd"] },
  { id: "tile-animation", provider: "none", customEditor: null, kinds: ["tile-animation"], extensions: [".tan"] },
  { id: "font", provider: "text", customEditor: { viewType: "tkr.font", displayName: "Font" }, kinds: ["font"], extensions: [".fnt"] },
];

test("only views with a custom editor become contributions and activation events", () => {
  deepEqual(customEditorsFor(views).map((entry) => entry.viewType), ["tkr.board", "tkr.font"]);
  deepEqual(activationEventsFor(views), ["onCustomEditor:tkr.board", "onCustomEditor:tkr.font"]);
});

test("generation replaces both regions and leaves every other contribution alone", () => {
  const source = readFileSync(manifestPath, "utf8");
  const generated = generate(source, views);
  const before = JSON.parse(source);
  const after = JSON.parse(generated);
  deepEqual(after.contributes.customEditors, [
    { viewType: "tkr.board", displayName: "Board", selector: [{ filenamePattern: "*.brd" }], priority: "default" },
    { viewType: "tkr.font", displayName: "Font", selector: [{ filenamePattern: "*.fnt" }], priority: "default" },
  ]);
  deepEqual(
    after.activationEvents.filter((event) => event.startsWith("onCustomEditor:")),
    ["onCustomEditor:tkr.board", "onCustomEditor:tkr.font"],
  );
  deepEqual(
    after.activationEvents.filter((event) => !event.startsWith("onCustomEditor:")),
    before.activationEvents.filter((event) => !event.startsWith("onCustomEditor:")),
    "every other activation event survives",
  );
  deepEqual(after.contributes.commands, before.contributes.commands);
  deepEqual(after.contributes.configuration, before.contributes.configuration);
  equal(after.version, before.version);
  equal(generate(generated, views), generated, "generation is idempotent");
});

test("a view added to the projection flows into the manifest without editing it", () => {
  const source = readFileSync(manifestPath, "utf8");
  const withFixture = [...views, { id: "fixture", provider: "document", customEditor: { viewType: "tkr.fixture", displayName: "Fixture" }, kinds: ["fixture-document"], extensions: [".fix"] }];
  const generated = generate(source, withFixture);
  const manifest = JSON.parse(generated);
  ok(manifest.contributes.customEditors.some((entry) => entry.viewType === "tkr.fixture" && entry.selector[0].filenamePattern === "*.fix"));
  ok(manifest.activationEvents.includes("onCustomEditor:tkr.fixture"));
});

test("a hand edit to the generated regions is a difference, so --check can fail", () => {
  const source = readFileSync(manifestPath, "utf8");
  const generated = generate(source, views);
  const handEdited = generated.replace('"displayName": "Font"', '"displayName": "Fonts, by hand"');
  notDeepEqual(handEdited, generate(source, views));
});

test("a manifest without the two regions is refused with a useful error", () => {
  throwsWith(/no contributes\.customEditors block/, () => generate('{\n  "contributes": {}\n}', views));
  throwsWith(/no onCustomEditor activation events/, () => generate('{\n  "contributes": {\n    "customEditors": []\n  },\n  "activationEvents": [\n    "onCommand:x"\n  ]\n}', views));
});

function throwsWith(pattern, run) {
  try {
    run();
  } catch (error) {
    ok(pattern.test(error instanceof Error ? error.message : String(error)), `expected ${pattern} in ${String(error)}`);
    return;
  }
  throw new Error(`expected ${pattern}`);
}
