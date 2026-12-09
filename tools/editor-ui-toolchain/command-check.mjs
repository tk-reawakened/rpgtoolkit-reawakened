// ADR 0038 decision 7, as amended 2026-12-01 (story 11.31, #3746): no control in editor-ui holds its own action.
// The browser editor page (`tools/browser/editor-web/main.tsx`) is checked the same way, because its project buttons
// are controls too (#4884).
//
//   node tools/editor-ui-toolchain/command-check.mjs        prints each file's remaining own-action controls
//
// An own-action control is a JSX element with an `onClick` attribute. A control drawn from a declared command
// (`CommandButton`, `CommandMenuItem`, `CommandMenu`) has none. Two cases are not actions and are not counted:
//   - a selection, marked `data-editor-commands="exclude"` (picking a row, a file or a cell, as #2936 already excludes);
//   - the command toolkit and the palette themselves, which are how commands are run.
// In the browser editor page an own-action control is an `addEventListener("click", handler)` whose handler does not
// run a registry command; a handler that only calls `commands.execute("…")` is a dispatch.
//
// Files not yet converted are listed in `command-check-allowlist.json` with their exact count. The list may only
// shrink: a new own-action control fails, and so does a converted one until its count is lowered or its row removed.

import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const here = fileURLToPath(new URL(".", import.meta.url));
export const root = resolve(here, "../..");
export const sourceDir = join(root, "packages/editor-ui/src");
export const pageSourcePath = "tools/browser/editor-web/main.tsx";
export const allowListPath = join(here, "command-check-allowlist.json");

/** Command infrastructure: these files run commands, so their click handlers are the commands' entry points. */
export const INFRASTRUCTURE = new Set(["packages/editor-ui/src/command-scope.tsx", "packages/editor-ui/src/command-palette.tsx"]);

function isSelection(attributes) {
  return attributes.properties.some((property) =>
    ts.isJsxAttribute(property)
    && property.name.getText() === "data-editor-commands"
    && property.initializer !== undefined
    && ts.isStringLiteral(property.initializer)
    && property.initializer.text === "exclude");
}

/** Own-action controls in one source text: each with its line and element name. */
export function ownActions(fileName, text) {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found = [];
  const visit = (node) => {
    if (ts.isJsxAttribute(node) && node.name.getText() === "onClick") {
      const attributes = node.parent;
      const element = attributes.parent;
      if (!isSelection(attributes)) {
        found.push({ line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, element: element.tagName.getText() });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** Whether a click handler's body only calls `something.execute("…")`, which is a command dispatch. */
function isCommandDispatch(handler) {
  if (handler === undefined || (!ts.isArrowFunction(handler) && !ts.isFunctionExpression(handler))) return false;
  const body = handler.body;
  if (ts.isBlock(body)) {
    if (body.statements.length !== 1 || !ts.isExpressionStatement(body.statements[0])) return false;
    return isExecuteCall(body.statements[0].expression);
  }
  return isExecuteCall(body);
}

function isExecuteCall(node) {
  return ts.isCallExpression(node)
    && ts.isPropertyAccessExpression(node.expression)
    && node.expression.name.getText() === "execute";
}

/** Own-action click bindings in a plain-TS host page: each with its line. */
export function ownClickBindings(fileName, text) {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found = [];
  const visit = (node) => {
    if (ts.isCallExpression(node)
      && ts.isPropertyAccessExpression(node.expression)
      && node.expression.name.getText() === "addEventListener"
      && node.arguments.length >= 2
      && ts.isStringLiteral(node.arguments[0])
      && node.arguments[0].text === "click"
      && !isCommandDispatch(node.arguments[1])) {
      found.push({ line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1 });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** Own-action counts for every editor-ui source file that has any, keyed by repository-relative path. */
export function countOwnActions() {
  const counts = {};
  for (const name of readdirSync(sourceDir, { recursive: true, encoding: "utf8" }).sort()) {
    if (!/\.tsx?$/.test(name)) continue;
    const path = relative(root, join(sourceDir, name)).split("\\").join("/");
    if (INFRASTRUCTURE.has(path)) continue;
    const found = ownActions(path, readFileSync(join(sourceDir, name), "utf8"));
    if (found.length > 0) counts[path] = found.length;
  }
  const page = ownClickBindings(pageSourcePath, readFileSync(join(root, pageSourcePath), "utf8"));
  if (page.length > 0) counts[pageSourcePath] = page.length;
  return counts;
}

/** Compare counts with the allow-list. Returns the problems, empty when the check passes. */
export function compare(counts, allowList) {
  const problems = [];
  for (const [path, count] of Object.entries(counts)) {
    const allowed = allowList[path];
    if (allowed === undefined) problems.push(`${path}: ${count} control(s) with their own action. Use CommandButton with a declared command (ADR 0038), or mark a selection data-editor-commands="exclude".`);
    else if (count > allowed) problems.push(`${path}: ${count} own-action controls, more than the ${allowed} allowed. New actions must be declared commands (ADR 0038).`);
    else if (count < allowed) problems.push(`${path}: ${count} own-action controls, fewer than the ${allowed} listed. Lower its count in ${relative(root, allowListPath)}: the list only shrinks.`);
  }
  for (const path of Object.keys(allowList)) {
    if (path.startsWith("//")) continue;
    if (counts[path] === undefined) problems.push(`${path} has no own-action controls left: remove its row from ${relative(root, allowListPath)}.`);
  }
  return problems;
}

export function readAllowList() {
  const parsed = JSON.parse(readFileSync(allowListPath, "utf8"));
  return Object.fromEntries(Object.entries(parsed).filter(([key]) => !key.startsWith("//")));
}

/**
 * Every exported command set in the built editor packages, with the module it came from. Reads `dist/`, so run after
 * `tsc -b`; the sources are scanned only to find which modules declare sets.
 */
export async function commandSets() {
  const sets = [];
  for (const pkg of ["editor-model", "editor-ui"]) {
    const src = join(root, "packages", pkg, "src");
    for (const name of readdirSync(src, { recursive: true, encoding: "utf8" }).sort()) {
      if (!/\.tsx?$/.test(name) || name === "command-definitions.ts") continue;
      if (!/\bdefineCommands\s*[<(]/.test(readFileSync(join(src, name), "utf8"))) continue;
      const built = join(root, "packages", pkg, "dist", name.replace(/\.tsx?$/, ".js"));
      const module = await import(pathToFileURL(built).href);
      for (const [exported, value] of Object.entries(module)) {
        if (typeof value === "object" && value !== null && value[Symbol.for("tk-reawakened.commandSet")] === true) {
          sets.push({ module: `packages/${pkg}/src/${name}`, exported, definitions: value.definitions });
        }
      }
    }
  }
  return sets;
}

/** Ids declared by more than one set, each with where it is declared. */
export function duplicateIds(sets) {
  const where = new Map();
  for (const set of sets) for (const definition of set.definitions) {
    where.set(definition.id, [...(where.get(definition.id) ?? []), `${set.module}#${set.exported}`]);
  }
  return [...where].filter(([, places]) => places.length > 1).map(([id, places]) => `${id}: ${places.join(", ")}`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const counts = countOwnActions();
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
  for (const [path, count] of Object.entries(counts)) console.log(`${String(count).padStart(4)}  ${path}`);
  console.log(`${String(total).padStart(4)}  own-action controls in ${Object.keys(counts).length} files`);
  const problems = compare(counts, readAllowList());
  for (const problem of problems) console.error(problem);
  process.exitCode = problems.length === 0 ? 0 : 1;
}
