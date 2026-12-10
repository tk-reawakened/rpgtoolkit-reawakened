/**
 * The pure asset resolver (docs/spec/formats/README.md#paths-inside-files, AD-5).
 *
 * A reference stored in a game file is a path relative to the folder of that
 * file's type (`village\inn.brd` under `Boards/`), and it may repeat the type
 * folder (`Item\npc.itm`). This module turns such a reference into the
 * canonical `AssetKey` of the matching entry in a host-supplied `AssetIndex`,
 * applying docs/spec/formats/README.md#paths-inside-files's rules: `\` and `/` are equivalent, matching is
 * case-insensitive, a leading type folder is stripped, subfolders are allowed,
 * and inside a package the main file's `projectPath` is ignored (AD-5).
 *
 * There is no file system and no guessing: a reference that matches no entry in
 * the index is `ok: false` (AD-18), never a synthesised path. The resolver never
 * throws.
 */

import type { AssetKey } from "../../ports/keys.ts";
import { err, ok, type Result } from "../result.ts";
import {
  asciiLower,
  foldPath,
  projectFolder,
  resolveReference,
  stripTypeFolder,
  typeFolder,
  type AssetKind,
} from "../main-file/layout.ts";
import type { AssetIndex, AssetRoot } from "./model.ts";

/** The format specification section these rules implement. */
const SECTION = "docs/spec/formats/README.md#paths-inside-files";

/**
 * Build the resolver's lookup over the paths a host can serve (AD-5).
 *
 * Fold each path once with `foldPath`(docs/spec/formats/README.md#paths-inside-files: separators normalised, case
 * folded) and keep the folded form as the canonical key, so a lookup is
 * insensitive to the case the caller and the host each happen to use. The
 * first path wins when two paths fold to the same key.
 */
export function createAssetIndex(paths: readonly string[]): AssetIndex {
  const keys: AssetKey[] = [];
  const byKey = new Map<string, AssetKey>();
  for (const path of paths) {
    const key = assetKey(path);
    keys.push(key);
    if (!byKey.has(key)) {
      byKey.set(key, key);
    }
  }
  return { paths: [...paths], keys, byKey };
}

/**
 * The canonical key of a path: always `/` separators and a case fold
 * (docs/spec/formats/README.md#paths-inside-files). Two references that differ only by case or separator
 * share one key, which is what makes the lookup case-insensitive (AD-5).
 */
export function assetKey(path: string): AssetKey {
  return foldPath(path) as AssetKey;
}

/**
 * The root-relative path a reference of `kind` names(docs/spec/formats/README.md#paths-inside-files, AD-5):
 * `<TypeFolder>/<reference with the type prefix stripped>`, prefixed with
 * `Game/<projectPath>/` for a game folder. A package ignores `projectPath`
 * (AD-5, docs/spec/formats/packaging-and-paths.md, so its reference resolves at the package root.
 */
function referencePath(root: AssetRoot, kind: AssetKind, reference: string): string {
  if (root.kind === "package") {
    return `${typeFolder(kind)}/${stripTypeFolder(kind, reference)}`;
  }
  return resolveReference("", root, kind, reference);
}

/**
 * Resolve `kind`'s `reference` against the index (docs/spec/formats/README.md#paths-inside-files, AD-5).
 *
 * The reference is normalised (`\` to `/`, case folded, leading type folder
 * stripped) and looked up; the canonical key of the matching entry is returned,
 * so two spellings of the same file give one key. A reference with no matching
 * entry is a located failure citing docs/spec/formats/README.md#paths-inside-files — the resolver never invents a path and
 * never throws.
 */
export function resolveAsset(
  index: AssetIndex,
  root: AssetRoot,
  kind: AssetKind,
  reference: string,
): Result<AssetKey> {
  const path = referencePath(root, kind, reference);
  const key = assetKey(path);
  const resolved = index.byKey.get(key);
  if (resolved === undefined) {
    return err({
      offset: 0,
      section: SECTION,
      message: `asset "${path}" is not in the index (missing asset)`,
    });
  }
  return ok(resolved);
}

/**
 * The stored reference a resolved key came from, relative to its asset-type
 * folder(docs/spec/formats/README.md#paths-inside-files): the inverse of `referencePath`. An
 * actor or sprite keeps this reference as its `source` (actors.md#actor-data-and-identity), so a
 * later asset request resolves it under the type folder again. A key outside
 * this root's project and type folders is returned unchanged, so no path is invented.
 */
export function storedReference(root: AssetRoot, kind: AssetKind, key: AssetKey): string {
  const prefix = root.kind === "package"
    ? `${typeFolder(kind)}/`
    : `${projectFolder("", root)}${typeFolder(kind)}/`;
  const foldedPrefix = foldPath(prefix);
  const folded = foldPath(key);
  return folded.startsWith(foldedPrefix) ? folded.slice(foldedPrefix.length) : key;
}

/** A resolved tile reference (docs/spec/formats/README.md#tile-references). */
export type ResolvedTileReference =
  | { readonly kind: "empty" }
  | { readonly kind: "tileset"; readonly tileset: string; readonly tile: number; readonly asset: AssetKey }
  | { readonly kind: "isometric"; readonly tileset: string; readonly tile: number; readonly asset: AssetKey }
  | { readonly kind: "singleTile"; readonly path: string; readonly asset: AssetKey }
  | { readonly kind: "animatedTile"; readonly path: string; readonly asset: AssetKey };

/**
 * Resolve a tile reference against the index (docs/spec/formats/README.md#tile-references, docs/spec/formats/README.md#tile-references).
 *
 * Tile references take four forms:
 * - `name.tstN` -> tile N of `Tiles\name.tst`
 * - `name.isoN` -> tile N of `Tiles\name.iso`
 * - `name.gph` -> single-tile file `Tiles\name.gph`
 * - `name.tan` -> animated tile `Tiles\name.tan`
 *
 * Empty strings return `{ kind: "empty" }`. References with no matching entry in
 * `index` fail with a located FormatError citing docs/spec/formats/README.md#paths-inside-files.
 */
export function resolveTileReference(
  index: AssetIndex,
  root: AssetRoot,
  reference: string,
): Result<ResolvedTileReference> {
  if (reference === "") {
    return ok({ kind: "empty" });
  }
  const dot = reference.lastIndexOf(".");
  if (dot < 0) {
    return err({
      offset: 0,
      section: SECTION,
      message: `invalid tile reference "${reference}": no extension found (docs/spec/formats/README.md#tile-references)`,
    });
  }
  const ext = asciiLower(reference.slice(dot + 1, dot + 4));
  const rest = reference.slice(dot + 4);

  if ((ext === "tst" || ext === "iso") && rest.length > 0 && /^\d+$/.test(rest)) {
    const tilesetName = reference.slice(0, dot + 4);
    const tileIndex = parseInt(rest, 10);
    const resolved = resolveAsset(index, root, "tiles", tilesetName);
    if (!resolved.ok) {
      return resolved;
    }
    return ok({
      kind: ext === "tst" ? "tileset" : "isometric",
      tileset: tilesetName,
      tile: tileIndex,
      asset: resolved.value,
    });
  }

  if (ext === "gph" && rest === "") {
    const resolved = resolveAsset(index, root, "tiles", reference);
    if (!resolved.ok) {
      return resolved;
    }
    return ok({
      kind: "singleTile",
      path: reference,
      asset: resolved.value,
    });
  }

  if (ext === "tan" && rest === "") {
    const resolved = resolveAsset(index, root, "tiles", reference);
    if (!resolved.ok) {
      return resolved;
    }
    return ok({
      kind: "animatedTile",
      path: reference,
      asset: resolved.value,
    });
  }

  return err({
    offset: 0,
    section: SECTION,
    message: `unrecognised tile reference "${reference}" (docs/spec/formats/README.md#tile-references)`,
  });
}
