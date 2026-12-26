// The exporter's own exclusion policy for project files (docs/spec/formats/packaging-and-paths.md#distribution-package).
// Pack validation uses the same predicate so a launch reference cannot name a file the package will strip.

import { foldPath } from "@tk-reawakened/core";

export const EDITOR_ONLY_EXTENSIONS: ReadonlySet<string> = new Set([".tkrscn", ".tkrtst", ".tkrtle", ".tkrpack", ".tkrproj"]);

/** Whether the produced archive excludes `path` as a file (editor-only type, creator test, script-spec helper or a reserved area). */
export function exporterExcludesPath(path: string): boolean {
  const folded = foldPath(path.replaceAll("\\", "/"));
  const parts = folded.split("/");
  if (["saved", ".tkr", ".tkr-history", ".tkr-exports", ".tkr-tests"].includes(parts[0] ?? "") && parts.length > 1) return true;
  if (parts[0] === "prg" && parts[1] === "script-spec") return true;
  const name = parts.at(-1) ?? "";
  if (name.endsWith(".spec.prg")) return true;
  const dot = name.lastIndexOf(".");
  return dot >= 0 && EDITOR_ONLY_EXTENSIONS.has(name.slice(dot));
}
