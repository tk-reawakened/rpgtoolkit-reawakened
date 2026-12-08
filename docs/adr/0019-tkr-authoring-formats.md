# ADR 0019 — Native authoring formats are `.tkr*` YAML documents; the editor builds legacy files from them

* **Status:** Accepted (owner decisions, 2026-11-09). **Amended 2026-11-11** ([below](#amendment-2026-11-11-one-editor-two-files-the-common-stamp)), approved by the owner on 2026-11-11 by merging [#1843](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/1843); the amendment closed [#1839](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1839).
* **Board authoring amended 2026-11-21:** [native scenes are the only authoring format for the scene editor](#native-scene-authoring), tracked in [#1851](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1851).
* **Date:** 2026-11-09
* **Settles:** the follow-up ADR 0005 calls for ("before the editor writes any project to disk"), for authoring documents only
* **Context documents:** [ADR 0005](0005-independent-product-v1-and-native-format.md), [ADR 0009](0009-compatibility-layer-not-the-model.md), [spec/formats/tkr-authoring.md](../spec/formats/tkr-authoring.md), research [flow 11](../../_bmad-output/initiative-rpgtoolkit-reawakened/research-editor-ux-for-beginners/flows/11-tile-asset-and-board-architecture.md)

## Summary

In plain terms:

1. **New file types we invent are named `.tkr<something>` and written in YAML.** People can read them, diff them in Git and put comments in them.
2. **The first three are `.tkrscn` (a scene), `.tkrtile` (a tile set and its recipes) and `.tkrpack` (a pack of ready-to-paste scene assets).**
3. **They are editor files.** The author edits a `.tkrscn`; when it is saved, the editor builds the ordinary `.brd` (and any `.tst`, `.iso`, `.tbm` it needs) that the engine already plays. The engine does not read the new files yet.
4. **Later, the engine may read `.tkrscn` directly.** The schema is written so that is possible without changing it.

## Context

ADR 0005 permits a native format "when legacy formats limit a feature" and leaves open its name, extension, container, schema policy and whether legacy formats stay editable. It requires a follow-up decision before the editor writes a native project to disk.

The editor research (flows 01, 03, 10 and 11) found authoring data the legacy board cannot hold: stable identities for floors and objects, friendly floor names, which pasted asset produced which records, how a wall was traced (so it can be traced again), editable tile recipes, and named scene assets with built-in collision and walk-behind. Putting that data into `.brd` residue would hide it from authors and tools; dropping it would make the editor's helpers one-shot.

## Decision

1. **Naming.** Every new TK Reawakened file format uses the extension `.tkr` followed by a short kind (`.tkrscn`, `.tkrtile`, `.tkrpack`). The schema identifier inside the file is `tkr-<kind>/<major>.<minor>` (for example `tkr-scn/1.0`), matching the existing `tkr-index/<major>.<minor>` convention.
2. **Encoding.** These files are YAML 1.2 text in UTF-8 under the restrictions of [tkr-authoring.md](../spec/formats/tkr-authoring.md#1-shared-conventions): no anchors, aliases or custom tags; integers for pixels and ticks; a fixed key order on write, so the same document always produces the same bytes.
3. **Editor-only for now.** The files are read and written by `editor-model`. `core` does not gain a reader. The YAML library is an `editor-model` dependency, never a `core` one, and must pass G6 (the `yaml` npm package, ISC, is the expected choice; it is pinned when `editor-model` lands).
4. **A scene builds a board.** A `.tkrscn` is the source of truth for one board. Saving it builds the `.brd` next to it, deterministically, through the board writer `core` already has. The `.brd` is a build output; an outside edit to it is detected by hash and offered as an import, never silently overwritten.
5. **Legacy stays first-class for play.** Opening a legacy `.brd` creates a `.tkrscn` by import; legacy indices and unmodelled fields are kept (AD-18). The runner keeps playing `.brd`, `.tst`, `.iso`, `.tan` and `.tbm`.
6. **Not shipped.** Editor-only files are left out of the distribution package (T-70); only the built files go to players.
7. **Forward path.** A later ADR may let `core` read `.tkrscn` through an `AssetDecoder` (AD-31). The schema therefore contains nothing editor-specific that a runtime reader could not ignore.

## Consequences

* The board editor's document is a `.tkrscn`; AD-19's "one document per file" applies to it, and the generated `.brd` is not a second editable document.
* Script-visible slot order (vectors by handle, programs and items by index) is preserved across builds: list order in the scene is slot order, and builds never reorder existing entries.
* Packaging excludes `*.tkrscn`, `*.tkrtile` and `*.tkrpack`.
* `docs/spec/formats/tkr-authoring.md` is the normative page; code follows it (G7, docs first).
* Golden tests are unaffected: the runner's inputs do not change.

## Alternatives considered

* **Sidecar next to `.brd`** (the `.brd` stays the source). Rejected: two sources of truth, and every helper has to reconcile its data with an edited `.brd`.
* **Native runtime format now.** Rejected for now: it needs engine work, new goldens and a hydration path, and nothing the editor needs today requires it.
* **JSON.** Rejected by the owner: no comments, noisier diffs. YAML under the restrictions above keeps JSON's determinism.
* **`.tkscn`.** Rejected: new formats use the `tkr` prefix (decision 1).

## Amendment (2026-11-11): one editor, two files; the common stamp

From the owner's answers of 2026-11-11 on [#1839](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1839). It was approved by the owner on 2026-11-11 by merging [#1843](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/1843). Where it replaces a sentence above, this section is the rule.

The common stamp below still applies. The two-writer choice from this amendment has been replaced by [native scene authoring](#native-scene-authoring).

1. **The stamp is the common one** (replaces the second sentence of decision 1). A `.tkr*` document starts with `contract` and `version` as [native-contracts.md](../spec/formats/native-contracts.md#stamp) defines them. The `schema: tkr-<kind>/<major>.<minor>` identifier is withdrawn. The three formats are pre-release (`1.0.0-pre.N`): version 1.0.0 is a promise ([ADR 0023](0023-native-data-contracts-versioning-identity-and-sidecars.md) decision 2) and they have not made it.
2. **The extensions stand** (`.tkrscn`, `.tkrtile`, `.tkrpack`). ADR 0023 decision 11 is amended in the same change so that a kind code is three or more letters.
3. **One contract page each.** [tkr-authoring.md](../spec/formats/tkr-authoring.md) is the draft that the scene contract of story 27.8 and the tileset and asset-pack contracts are written from. There is one scene contract, not two. Each extension enters the native registry with its contract page.
4. **The scene editor saves `.tkrscn` only.** The [2026-11-21 amendment](#native-scene-authoring) supersedes both the original implicit import and this amendment's direct `.brd` save path.
5. **What a scene, a tileset and a pack add** is the reason for this ADR and is unchanged: stable identities for floors and objects; which placed asset produced which records; how a wall was traced; and **collision and walk-behind stored with the art** (a tile's `collision` and `wallCapUnder`, a pack asset's `solid` and `under` vectors), from which the editor builds the board's vectors.
6. **Timing.** These three formats come forward into the first release for the scene editor ([ADR 0005](0005-independent-product-v1-and-native-format.md), second amendment). Every other native contract stays deferred.

**Still to prove before the scene save path is built:** ADR 0022 D2 makes the host's text document the authority for a native text file. A canvas that edits YAML through structured commands is first proved on the animation clip (story 27.6).

## Amendment (2026-11-20): native tileset filename

Use `.tkrtst` for the native tileset. The shorter name leaves `.tkrtle` available for the separate tile document, which is not registered by this amendment.

This replaces the tileset naming and packaging portions of the original decision and the previous amendment. The `tileset` stamp and current YAML shape do not change in this filename cutover. The native registry, declared scene references, project checks, rename and packaging use only `.tkrtst`. The former `.tkrtile` extension is not an alias and no migrator is provided. This does not change legacy `.tst`, `.iso` or `.tan` files.

See the [approved terrain decisions](../design/terrain-scene-formats.md#approved-cutover-decisions) for the subsequent slots, geometry and artwork work; those wire changes are not part of the filename amendment.

## Amendment: retained terrain and standalone tiles

These decisions are the current pre-release rule. The [terrain design](../design/terrain-scene-formats.md#approved-cutover-decisions) records the approved choices.

1. A `.tkrtle` is a `tile` document whose path is its identity. A `.tkrtst` is a `tileset` document containing standalone tile paths, terrain recipes and explicit output allocations; it does not embed tile definitions. A scene refers to tiles with `{tile: <.tkrtle path>}` and terrain with `{tileset: <.tkrtst path>, terrain: <local terrain id>}`. The previous embedded-tile reference is rejected.
2. The scene keeps authored terrain spans and per-cell manual overrides separately from base tiles. The resolved board contains only chosen tiles. A `.tkrtol` is declarative, not executable code or permission to load a plugin.
3. The tileset alone owns persistent 1-based output slots. Palette reorder does not change output indices. A retired slot encodes a transparent tombstone; builders never allocate or recycle slots. Raised isometric recipes remain authored; a target that uses them refuses until their visual, collision and draw-order lowering is proven.
4. Tiles can select ordinary raster rectangles or stable frame/region IDs from managed artwork. Artwork owns pixels and region coordinates. A tile's solid and walk-behind geometry are independent, explicit and anchor-relative. Reusable tiles or pack assets may offer named activation areas; only explicit scene bindings lower them to program triggers.
5. The reader, writer, reference inventory, rename, schema, registry, compiler and packaging change together. The runtime still consumes compiled legacy files, not YAML. Opening or saving a legacy board directly still does not import it.

At this cutover, writers emit scene and tileset `1.0.0-pre.2`; standalone tile remains `1.0.0-pre.1`.

**Rejected:** retaining embedded tile IDs beside paths creates two authorities for one tile. Deriving slots from palette order makes reorganization alter game output. Baking terrain into direct tile runs discards authored shape. No art codec or raised-isometric lowering is implied.

<a id="native-scene-authoring"></a>
## Amendment (2026-11-21): import a board to edit a scene

**Edit the scene, not the board the game runs.** The owner chose one authoring format rather than maintaining two ways to edit the same map. This makes boards the exception to [ADR 0005's legacy authoring rule](0005-independent-product-v1-and-native-format.md#amendment-2026-11-21-native-scene-authoring).

1. **A `.tkrscn` is the scene editor's only editable document.** Preview and play legacy boards. The compatibility reader and board writer remain: imported games can still run their existing boards, and saving a scene still produces the board and artifacts the game needs. Do not build a new direct-save adapter. Existing legacy board tools remain available during the transition so work that is not yet possible in a native scene is not stranded.
2. **Import only when asked.** In either editor host, **Import as Scene** shows the source, same-stem destination and conversion findings. Confirming creates and opens only the new scene. Opening a board, opening the review, cancelling it, or refusing an unsupported value writes nothing. Never replace an existing scene. Recheck the source bytes and destination immediately before the write.
3. **Import is not permission to replace the original board.** Keep its name so existing game links can continue to work after an author chooses to use the compiled board. The first build over that existing file still needs the separate build-output review and history protection; confirming the import does not claim ownership, write an ownership record, or rewrite `.brd` bytes. The separate recovery workflow for an externally edited generated board is unchanged.

See [the scene import contract](../spec/formats/native-scene.md#import-from-a-board-to-a-scene).

<a id="exact-diagonal-terrain-matching"></a>
## Amendment (2026-12-05): opt-in exact-diagonal terrain matching

The scenery seam review reproduced a same-tile-ID collision in the reduced `blob-8` model ([#4700](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4700); the independent source-painter diagnostic is in [#4729](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4729)). A transition tile's source-faithful corner pixels can depend on diagonal cells that the reduced model intentionally omits.

1. **Keep existing models unchanged.** `cardinal-4` and `blob-8` retain their current masks, choice results, IDs and output slots. Existing documents are never reinterpreted or migrated.
2. **Add an explicit exact model.** `blob-8-exact` is an opt-in mode of `builtin/neighbour-match@1.1.0`. It retains all four cardinal and all four diagonal bits for every cell, yielding 256 distinct situations. `complete` requires exactly one matching rule for each situation; `partial` reports gaps and a build encountering one still fails. Existing `builtin/neighbour-match@1.0.0` supports only the existing models.
3. **Keep deterministic choice.** The exact model's variation hash includes the full eight-bit mask; hashing and reduction for existing models remain unchanged. Unrelated cells, labels, path spellings and input rule order remain outside the hash.
4. **Preserve explicit output allocations.** Exact-mode artwork uses new tile identities and append-only slots. Existing tile identities, pixels and slot assignments remain intact; builders do not derive, renumber or recycle allocations.
5. **Prove authored output, not just matcher choice.** A source-faithful transition may use exact mode where the reduced model cannot represent its source-painter context. The mode does not itself guarantee visual continuity: compiled output pixels and real scene builds still require proof.

This is an additive pre-release capability, not a change to the meaning of the established `blob-8` recipe.
