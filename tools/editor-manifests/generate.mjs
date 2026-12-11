// Generate the VS Code extension's document-kind manifest from the kind registry (ADR 0026 decision 7; #2495).
//
//   node tools/editor-manifests/generate.mjs [--check] [--root <dir>]
//
// `packages/editor-model/src/editor-manifests.ts` says which editor view edits each registered kind and what that view
// ships as in the Extension Manifest. This tool projects it into `extensions/editor/package.json`: the
// `contributes.customEditors` entries and the `onCustomEditor:` activation events. It rewrites only those two regions, so
// every other contribution (commands, keybindings, languages, configuration) stays exactly as written by hand.
//
// `--check` re-runs the generator in memory, compares the result with the committed manifest and exits non-zero when they
// differ, so a kind added to the registry can never leave the extension manifest behind. `pnpm build` runs it, and
// `tools/editor-manifests/test/generate.test.mjs` proves both directions.
//
// The registry is read from its build output because this tool runs after `tsc -b` (as `tools/catalogue` reads the
// catalogue). It needs no `vscode` module: the projection itself imports nothing at runtime.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

/** The repository root, or `--root` for a test fixture. */
export function repoRoot(argv = process.argv.slice(2)) {
  const flag = argv.indexOf("--root");
  return flag === -1 ? resolve(here, "..", "..") : resolve(argv[flag + 1]);
}

/** The manifest path for a checkout root. */
export function manifestPath(root) {
  return join(root, "extensions", "editor", "package.json");
}

/**
 * Load the registry's projection from the editor model's build output. `tsc -b` must have run first; the error says so
 * rather than reporting a missing file.
 */
export async function loadProjection(root) {
  const kindsPath = join(root, "packages", "editor-model", "dist", "kinds.js");
  const manifestsPath = join(root, "packages", "editor-model", "dist", "editor-manifests.js");
  let kinds;
  let manifests;
  try {
    kinds = await import(pathToFileURL(kindsPath).href);
    manifests = await import(pathToFileURL(manifestsPath).href);
  } catch (error) {
    throw new Error(`The editor model's build output is missing (${error instanceof Error ? error.message : String(error)}). Run \`pnpm build\` or \`tsc -b\` first.`);
  }
  const problems = manifests.editorViewProblems(kinds.DOCUMENT_KINDS);
  if (problems.length > 0) {
    throw new Error(`The kind registry's editor views are inconsistent:\n${problems.map((problem) => `  ${problem.code}: ${problem.detail}`).join("\n")}`);
  }
  return manifests.editorViewManifests(kinds.DOCUMENT_KINDS);
}

/** The `customEditors` contributions, in manifest order; only views that ship a custom editor have one. */
export function customEditorsFor(views) {
  return views.flatMap((view) => view.customEditor === null ? [] : [{
    viewType: view.customEditor.viewType,
    displayName: view.customEditor.displayName,
    selector: view.extensions.map((extension) => ({ filenamePattern: `*${extension}` })),
    priority: "default",
  }]);
}

/** The `onCustomEditor:` activation events, in manifest order. */
export function activationEventsFor(views) {
  return views.flatMap((view) => view.customEditor === null ? [] : [`onCustomEditor:${view.customEditor.viewType}`]);
}

/** The `customEditors` value as JSON text at the manifest's own two-space indentation. */
export function customEditorsText(entries) {
  const quote = (value) => JSON.stringify(value);
  const lines = ['    "customEditors": ['];
  entries.forEach((entry, entryIndex) => {
    lines.push("      {");
    lines.push(`        "viewType": ${quote(entry.viewType)},`);
    lines.push(`        "displayName": ${quote(entry.displayName)},`);
    lines.push('        "selector": [');
    entry.selector.forEach((selector, selectorIndex) => {
      lines.push("          {");
      lines.push(`            "filenamePattern": ${quote(selector.filenamePattern)}`);
      lines.push(`          }${selectorIndex === entry.selector.length - 1 ? "" : ","}`);
    });
    lines.push("        ],");
    lines.push('        "priority": "default"');
    lines.push(`      }${entryIndex === entries.length - 1 ? "" : ","}`);
  });
  lines.push("    ]");
  return lines.join("\n");
}

/** Replace the `"customEditors": [...]` value, and nothing else. */
function replaceCustomEditors(source, text) {
  const key = '    "customEditors": [';
  const start = source.indexOf(key);
  if (start === -1) throw new Error("extensions/editor/package.json has no contributes.customEditors block.");
  if (source.indexOf(key, start + 1) !== -1) throw new Error("extensions/editor/package.json has more than one contributes.customEditors block.");
  const open = start + key.length - 1;
  let depth = 0;
  let end = -1;
  for (let index = open; index < source.length; index += 1) {
    const character = source[index];
    if (character === "[") depth += 1;
    else if (character === "]") {
      depth -= 1;
      if (depth === 0) { end = index; break; }
    }
  }
  if (end === -1) throw new Error("extensions/editor/package.json contributes.customEditors does not close.");
  return source.slice(0, start) + text + source.slice(end + 1);
}

/** Replace the contiguous run of `onCustomEditor:` activation events, and nothing else. */
function replaceActivationEvents(source, events) {
  const lines = source.split("\n");
  const matches = lines.flatMap((line, index) => /^    "onCustomEditor:[^"]*",?$/.test(line) ? [index] : []);
  if (matches.length === 0) throw new Error("extensions/editor/package.json has no onCustomEditor activation events.");
  const first = matches[0];
  const last = matches[matches.length - 1];
  if (last - first + 1 !== matches.length) throw new Error("extensions/editor/package.json's onCustomEditor activation events are not contiguous.");
  const next = lines[last + 1]?.trim() ?? "]";
  if (next.startsWith("]")) throw new Error("The onCustomEditor activation events end the activationEvents array; this generator expects events after them.");
  const generated = events.map((event) => `    ${JSON.stringify(event)},`);
  lines.splice(first, last - first + 1, ...generated);
  return lines.join("\n");
}

/** The manifest with both generated regions projected from `views`, and every other byte unchanged. */
export function generate(source, views) {
  const entries = customEditorsFor(views);
  if (entries.length === 0) throw new Error("The registry declares no view with a VS Code custom editor.");
  const withEditors = replaceCustomEditors(source, customEditorsText(entries));
  return replaceActivationEvents(withEditors, activationEventsFor(views));
}

/** The first differing line of two texts, for a useful `--check` message. */
function firstDifference(actual, expected) {
  const actualLines = actual.split("\n");
  const expectedLines = expected.split("\n");
  const limit = Math.max(actualLines.length, expectedLines.length);
  for (let index = 0; index < limit; index += 1) {
    if (actualLines[index] !== expectedLines[index]) {
      return `line ${index + 1}\n  committed: ${actualLines[index] ?? "<end>"}\n  generated: ${expectedLines[index] ?? "<end>"}`;
    }
  }
  return "no differing line";
}

async function main(argv) {
  const root = repoRoot(argv);
  const path = manifestPath(root);
  const views = await loadProjection(root);
  const committed = readFileSync(path, "utf8");
  const generated = generate(committed, views);
  if (argv.includes("--check")) {
    if (generated !== committed) {
      process.stderr.write(`extensions/editor/package.json does not match the kind registry: ${firstDifference(committed, generated)}\nRun \`pnpm editor-manifests:generate\` and commit the result.\n`);
      return 1;
    }
    process.stdout.write("extensions/editor/package.json matches the kind registry.\n");
    return 0;
  }
  writeFileSync(path, generated);
  process.stdout.write(`Wrote ${views.length} editor views to extensions/editor/package.json.\n`);
  return 0;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
