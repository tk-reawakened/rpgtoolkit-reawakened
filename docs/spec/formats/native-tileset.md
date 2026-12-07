# Native tileset contract (`.tkrtst`)

**Status: pre-release contract at the retained-terrain amendment.** This page defines the `.tkrtst` contract from [tkr-authoring.md](tkr-authoring.md#3-tile-recipe-document-tkrtile), [native-contracts.md](native-contracts.md), [ADR 0019](../../adr/0019-tkr-authoring-formats.md) and [ADR 0005](../../adr/0005-independent-product-v1-and-native-format.md). Standalone tiles, terrain recipes and output slots below are the whole current contract.

## In plain words

A `.tkrtst` file lists standalone `.tkrtle` tile documents, optional terrain recipes that choose among them, and the explicit output slots the editor builds. Its path names the document. A scene refers to the tileset by path for a terrain, and to a tile by that tile document's path. Collision and walk-behind geometry are stored with the tile document, not copied into the tileset.

The document uses the shared native stamp and plugin-block rules. Its own top-level fields are closed: a misspelled key is an error. No top-level `id` is used; identity is the normalized project-relative path, extension included.

## Stamp and top-level shape

`contract` is exactly `tileset`; `version` is text in the shared semantic-version form. Both are the first two keys. Writers emit `1.0.0-pre.2` until a released version is approved. Optional `tags`, `metadata` and `pluginData` follow shared rules. The contract's fields are `name`, `expects`, `tiles`, optional `terrains`, optional authored `sources` and `isoBlocks`, and `outputBinding`. No other top-level key is accepted. The [tileset schema](../schemas/tkr-tileset.schema.json) checks the structural shape, including that `blob-8-exact` requires the resolver version `1.1.0`; readers additionally validate cross-field relationships, identities and output allocations.

```yaml
contract: tileset
version: 1.0.0-pre.2
name: Village Master Tileset
expects: {projection: 2d, cellSize: [32, 32]}
tiles:
  - {tile: Tiles/grass-main.tkrtle}
  - {tile: Tiles/stone-wall-base.tkrtle}
terrains:
  - id: grass
    name: Meadow
    resolver: {provider: builtin, id: neighbour-match, version: 1.0.0}
    neighbours: cardinal-4
    coverage: complete
    sync: independent
    rules:
      - id: all
        when: {}
        use: {tile: Tiles/grass-main.tkrtle}
outputBinding:
  target: Tiles/village_auto.tst
  detail: 1
  slots:
    - {slot: 1, tile: Tiles/grass-main.tkrtle}
    - {slot: 2, tile: Tiles/stone-wall-base.tkrtle}
```

## Fields

All pixel and grid values are exact integers. Coordinates and cell indices are zero-based. Lists preserve authored order and have unique `id` values within their own list. IDs use lowercase kebab-case as in the shared authoring conventions; they are local names, not document identities. Paths are project-relative `/` paths and resolve from the project root. A missing or ambiguous source, out-of-bounds cell, or duplicate local id is an error; no source is silently substituted.

### Common fields

| Field | Required | Contract |
|---|---:|---|
| `name` | yes | Non-empty display name. It has no identity or reference semantics. |
| `expects` | yes | `{projection, cellSize}`: `2d`, `iso-stacked` or `iso-rotated`, and positive `[width, height]` logical pixels every palette member must match. |

### Palette

`tiles` is a non-empty ordered list of closed `{tile: <.tkrtle path>}` mappings. Each path is a project-relative document identity, normalized with ASCII-only case folding; duplicate normalized identities are errors. A tile's name, artwork, timeline, role, collision and walk-behind geometry belong to its standalone document, never to this list.

### Tile art operations

A standalone tile's optional `kitbash` uses the operation below; the tileset does not copy it.

**Reawakened `cutCorner` rule (product choice, not a legacy-ordering claim).** Operations are applied in list order to the cropped cell before legacy pixel encoding. `clearHalf: false` leaves the cell unchanged. With `clearHalf: true`, clear the triangular half at the named corner to transparent; keep pixels whose centers lie exactly on the diagonal. For a cell of width `w` and height `h`, at zero-based pixel `(x, y)`, let `u = 2x + 1` and `v = 2y + 1`. Clear north-west when `u*h + v*w < 2*w*h`, north-east when `(2*w - u)*h + v*w < 2*w*h`, south-east when `(2*w - u)*h + (2*h - v)*w < 2*w*h`, and south-west when `u*h + (2*h - v)*w < 2*w*h`. Other pixels retain their source color and transparency. Multiple cuts therefore accumulate; no operation restores clear pixels.

### Sources

`sources` is an optional non-empty ordered list used only by `isoBlocks` faces. Each source has a unique local `id`, a `file` project-relative asset path, a `grid`, and `transparent` settings. `grid.width` and `.height` are positive pixel dimensions of a cell; `marginX`, `marginY`, `gapX`, and `gapY` are non-negative pixel values. A cell `[column, row]` identifies the source grid cell after margins and gaps. It must lie inside the source image; a partial final cell is not addressable. A palette tile does not use a sheet cell.

`transparent` is exactly one of `{mode: alpha}` or `{mode: colorKey, color: [r, g, b]}`. Each color channel is an integer from 0 through 255. Alpha mode preserves source alpha; color-key mode treats exactly that RGB value as transparent.

### Isometric blocks

`isoBlocks`, when present, is an ordered list of unique ids. Each entry has a non-empty name, positive integer `heightPixels`, `faces` with exactly `top`, `left`, and `right`, and `collision` (`walkable` or `solid`). Each face names a source id and cell pair and may carry an integer RGB `tint` offset with channels in `[-255, 255]`; omitted tint is `[0, 0, 0]`. The three faces are composed as one isometric block recipe.

`wallCapUnder` is optional and defaults to `false`. When `true`, it preserves the authored `isoBlocks` value; it does not define or emit an under polygon. Reusable tile documents use explicit anchor-relative `under` polygons under the owner-approved walk-behind direction, but that does not define a projected polygon for a raised `isoBlocks` recipe. Preserve the flag without generating geometry; raised-build refusal follows the [raised-isometric lowering rule](#not-decided-here).

A flat `.tst` binding emits only the `outputBinding.slots` allocations. An unreferenced block recipe stays in the authored YAML and is reported as not emitted; its presence does not block a flat build. A target requiring raised blocks follows the [raised-isometric lowering rule](#not-decided-here). Detail 150 describes a flat diamond, not a way to flatten a raised block.

### Built-in terrain matcher

This defines how the version-pinned `builtin/neighbour-match` resolver chooses a tile for the [terrain recipe proposal](../../design/tile-tool-contract-proposal.md#how-a-terrain-recipe-is-read). It does not register the proposed recipe or scene fields or define the legacy `t25-canonical` export order.

1. The scene supplies the eight `same` bits after resolving region ownership and the outside-grid rule. Bits 0 through 7 are `n`, `e`, `s`, `w`, `nw`, `ne`, `se`, `sw`. `cardinal-4` discards all diagonal bits. `blob-8` makes a diagonal present only when both adjacent cardinal bits are `same`; its value comes from the supplied mask. `blob-8-exact` keeps all eight supplied bits, regardless of adjacent cardinal values, and is supported by `builtin/neighbour-match@1.1.0`. Reduce the input only as specified by the selected model.
2. A rule matches only when all of its named neighbours are present and have their stated values. Omitting a neighbour makes no test of it. A recipe with overlapping rules or a rule that can match no situation is invalid. `complete` requires exactly one match for every situation of its selected model: 16 for `cardinal-4`, 47 for `blob-8`, and 256 for `blob-8-exact`. `partial` reports the count of missing situations; encountering one during a build is a located error, not a fallback.
3. A matched `use` selects one tile. A matched `variants` list has positive integer weights with total at most 4,294,967,295. Take the unsigned 32-bit FNV-1a hash (offset 2,166,136,261; multiplier 16,777,619) of the ASCII floor ID followed by a zero byte, the seed (default zero, signed 32-bit), cell `x` and `y` (unsigned 32-bit), and the one-byte mask after the selected model's reduction. The three four-byte values are little-endian. Take the hash modulo total weight and choose the first variant whose cumulative weight is strictly greater. Labels, path spellings, input rule order and unrelated scene cells do not enter the hash.

### Output binding

`outputBinding` is required and has exactly `target`, `detail` and `slots`. `target` is a project-relative destination path for the generated `.tst` output; it must not be a native-document identity or overwrite a source. `detail` is a positive integer legacy tile detail value. `slots` is the persistent 1-based allocation table described under [the terrain cutover](#terrain-cutover); the writer never derives or renumbers it. The build is deterministic for the same document and source bytes. The output is generated, not a second authoring document.

## Terrain cutover

This section replaces the embedding and source-order rules above at the [terrain cutover](../../adr/0019-tkr-authoring-formats.md#amendment-retained-terrain-and-standalone-tiles). The `tileset` stamp keeps its name under `.tkrtst`; the new palette uses [standalone tiles](native-tile.md#stamp-identity-and-fields).

- `expects: {projection, cellSize}` gives the projection and two positive integer pixel dimensions every member must match. `tiles` is an ordered palette of closed `{tile: <.tkrtle path>}` mappings. Duplicate normalized document identities are errors. Member names, geometry, artwork and timelines are not copied here; embedded tile records, source grids and sheet cells are obsolete and rejected.
- `terrains` is optional. Each record has a unique local `id`, non-empty `name`, `resolver: {provider, id, version}`, `neighbours`, `coverage`, `sync` and `rules`. Optional `outside` is `same` or `other` (default), optional `joins` is a non-empty list of other terrain `id`s in this same tileset whose cells count as `same` for this terrain ([nested terrain](native-scene.md#nested-terrain)), and optional `seed` is signed 32-bit (default zero). A `joins` entry that names this terrain, names no terrain of this document or repeats another entry is an error at that entry. `sync` is `lockstep` or `independent`; lockstep requires identical frame-duration sequences and phase for all selected animated tiles and may not mix still and animated tiles. `builtin/neighbour-match@1.0.0` supports `cardinal-4` and the reduced 47-state `blob-8`; opt-in `blob-8-exact` requires the explicit `builtin/neighbour-match@1.1.0` pin.
- A rule is a closed `{id, when, use}` or `{id, when, variants}` mapping. Rule IDs are unique within the terrain. `when` maps matcher directions to `same` or `other`; `{}` has no conditions. `use` is `{tile: <.tkrtle path>}`; `variants` is a non-empty ordered list of `{tile: <.tkrtle path>, weight}`. Every selected tile must resolve to one standalone tile document and be listed in `tiles`, comparing normalized document identities. A resolver pin that cannot be supplied blocks the affected build and cannot install or enable a plugin.
- `outputBinding` has required `target`, `detail` and `slots`. Slot rows are exactly `{slot, tile}`, `{slot, tile, cel}` or `{slot, reserved: true}`. `slot` is a unique integer from 1 through 32767; every number through the largest allocated slot has one row. Still members have one row; animated members have one row per distinct authored cel, including transparent or unused cels. A reserved row has no tile or cel. Allocations must name existing palette members and, where applicable, existing cels.
- Generate output tiles in numeric slot order, including tombstones at the target detail's transparent value. Retiring a tile/cel leaves its slot reserved even at the end; new allocations append. The writer and builder never derive or change slot numbers. Animated output uses the same allocated cel numbers.
- A flat binding names a `.tst` output under `Tiles/`. Native tiles produce references to that output using their allocated numbers. Animated members generate `<target stem>.tile-<hash>.tan` beside the `.tst`; `<hash>` is lowercase SHA-256 of normalized standalone tile identity (including ASCII case fold). Reordering palette, slots, cels or timeline does not change the animation filename.
- Rename inventory includes `tiles[].tile`, `terrains[].rules[].use.tile`, `terrains[].rules[].variants[].tile` and `outputBinding.slots[].tile`. A standalone tile rename changes paths, never slot integers. Terrain ID rename rewrites local terrain references in scenes.

## References and identity

A tileset document's identity is its path, extension included, under the shared native identity rules (ASCII-only case folding and path normalization). The path is stable until an explicit rename updates references. No document-level `id` is present.

A reference to a standalone tile is `{tile: <.tkrtle path>}`. It resolves to exactly one registered `tile` document; there is no tileset-local tile ID. A terrain reference is the pair `{tileset: <.tkrtst path>, terrain: <local terrain id>}`. The path resolves to exactly one registered `tileset` document, and the ID to exactly one terrain in that document. Rename updates document paths or local terrain IDs at the contract-defined sites.

## Plugin data

`pluginData` is an optional top-level mapping exactly as defined by [native-contracts.md#plugin-blocks](native-contracts.md#plugin-blocks). Each plugin id maps to a closed envelope containing only `version` and mapping-valued `data`; plugin payload stays opaque to the core and is preserved byte-for-byte by writers that do not own it. Plugins cannot add core fields or put blocks on palette members, terrains, sources or blocks. A plugin needing per-tile data keeps it in the standalone tile's own block. No plugin block has its own extension or registry row.

## Lowering and preservation

A tileset is source authoring data; the runtime continues to consume generated `.tst`, `.iso` and related legacy outputs, not `.tkrtst`. Building follows the source order and the deterministic recipe ordering above. Standalone tile collision and explicit `under` polygons are carried into generated scene/board output where representable. An `isoBlocks` recipe's `wallCapUnder` value is preserved but does not define emitted geometry; see the [isometric block rule](#isometric-blocks). If a legacy target cannot encode a selected field, the build must report it as unavailable rather than silently discarding or changing it. A writer changing one field preserves comments, unknown plugin payload, quoting, order, and all other unowned bytes under the shared in-place editing rules.

## Key disposition

| Original section-3 key(s) | Current normative destination or disposition |
|---|---|
| `contract`, `version` | Retained as the shared native stamp; tileset writers currently emit `1.0.0-pre.2`. |
| Tileset `id` | Removed. The document path is identity; path renames update references. No `id` alias is accepted. |
| `name` | Retained as the required display name; it is not identity. |
| `projection`, `cellSize` | Moved to required `expects.projection` and `expects.cellSize`; every palette member must match. |
| `sources[]` (`id`, `file`, `grid.{width,height,marginX,marginY,gapX,gapY}`, `transparent.mode`, `transparent.colorKey`) | Retained only for `isoBlocks` faces. See [Sources](#sources). The current transparent form is `{mode: alpha}` or `{mode: colorKey, color: [r, g, b]}`; the old `transparent.colorKey` spelling is not an alias. |
| `tiles[]` | Required ordered palette of closed `{tile: <.tkrtle path>}` mappings; see [Palette](#palette). Embedded tile records are rejected, with no alias or migrator. |
| Embedded tile `id` | Removed; the standalone tile document path is identity. No local tile-ID alias or migration is accepted. |
| Embedded tile `name`, `role`, `kitbash` (`op`, `diagonal`, `clearHalf`) | Owned by the standalone tile's `name`, `role` and `kitbash` fields; see [tile fields](native-tile.md#stamp-identity-and-fields) and [the cut-corner operation](#tile-art-operations). |
| Embedded tile `source`, `cell` | No tileset-local source/grid cell. A standalone tile uses an explicit raster sample or managed `{source, frame, region}` reference; no automatic grid-cell conversion is defined. |
| Embedded tile `collision` (`walkable` or `solid`) | Replaced by optional explicit `solid` outlines on standalone tiles. The old scalar is not geometry: no full-cell barrier is inferred; see [tile geometry](native-tile.md#geometry-and-program-activation). |
| `isoBlocks[]` (`id`, `name`, `heightPixels`, `faces.top/left/right`, face `source`/`cell`/`tint`, `collision`) | Retained as raised-block recipes; field and source-cell semantics are in [Isometric blocks](#isometric-blocks) and [Sources](#sources). A target requiring raised output is refused pending the specified lowering proof. |
| `isoBlocks[].wallCapUnder` | Preserved as authored data; it does not define or emit a polygon. See [Isometric blocks](#isometric-blocks). |
| `autotiles[]` (`id`, `name`, `mode`, `base.{source,cell}`, `border.{source,cell}`, `innerCorner.{source,cell}`, `exportOrder`) | Removed; no legacy alias or automatic conversion. Current [terrains](#terrain-cutover) use explicit rules and standalone tile paths, with no one-to-one mapping from these fields. `t25-canonical` is not defined here. |
| `outputBinding` (`target`, `detail`) | Required and retained. `target` and `detail` keep their current meanings; `slots` is additionally required and explicit. Allocations are never inferred. |
| `tags`, `metadata` | Shared stamp fields. |
| `pluginData` | Separate optional top-level plugin mapping; preserve under the [plugin-block rules](native-contracts.md#plugin-blocks). |
| Any other top-level key | Rejected by the closed current contract; no alias or migration from the embedded form. |

## Not decided here

- **Raised-isometric lowering.** `isoBlocks` remains authored. A target requiring raised output is refused with a located diagnostic until projected faces, draw order, solid collision and walk-behind are specified and verified in both isometric layouts.
- **Collision and wall-cap vector geometry.** A tile's explicit `solid` and `under` outlines are carried when representable; this page does not invent geometry for a legacy target that cannot encode them.
- **Artwork codec.** A standalone tile names an ordinary raster rectangle or a managed frame and region ([native-tile.md](native-tile.md)); no tool or managed-art codec is defined here.
- **Tileset-local tile identity.** There is none. A tile is its document path, and the previous `{tileset, tile: local-id}` spelling is rejected.
