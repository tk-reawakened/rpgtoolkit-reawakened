# BASIC DEMO release manifest and content installer

Status: normative boundary for the shared installer, written before its implementation under Jensen's delegated authority (2026-12-05). It refines the "Reusable library release manifest" and "Offline delivery and safe project ownership" sections of the [production contract](starter-contract.md); it does not change them.

**Owner direction, 2026-12-07:** all content the project creates is dedicated under CC0 1.0 Universal to the extent the project holds rights. Asked how to treat the packs that still recorded `NOASSERTION` for project-created material, the owner answered verbatim: “All the things we create should be CC0.” The packs now record that dedication. Provider terms and unrecorded generating accounts remain recorded as background; they are not waived, and no independent clearance or warranty that no other rights exist is claimed. Visual review remains a separate acceptance gate.

## In plain words

Every piece of starter content ships as a **pack**: a folder of ordinary project files plus one `pack.json` that says what the pack is, which files it holds, where each file came from and what licence covers it. A **catalog** lists the packs in one release. One installer reads a pack, checks every file against its recorded size and hash, works out exactly which project paths it would write, and hands those writes to the project-creation code. The installer never decides where a project lives, never overwrites a file and never changes a project that did not ask for the content.

Why one shared installer: the Demo, the asset families and the theme all need the same checks (hashes, licences, collisions). If each lived in its own host code, they would drift apart and a creator could get different safety from each. This page fixes the boundary so the family stories supply data and never a second installer.

The BASIC DEMO opening pack remains in the bundled catalog, but New Project lists it as unavailable and writes nothing when it is requested. Its artwork still needs review and the Hero and Mum source terms are not verified; being bundled does not establish approval or rights clearance.

## Where the files live

- A pack's sources are committed under `content/<group>/<pack-name>/`: `pack.json` and a `files/` folder laid out exactly as the files will appear in a project (`files/Boards/home.brd` is written as `Boards/home.brd`).
- A pack has no folder of its own: rule 1 (below) refuses any file path that does not begin with one of the 14 reserved asset folders or `Notices`. A `.tkrpack` stamp document — which a theme lists under `authoring` and the exporter never ships — is kept among the game's bitmaps in the shipped packs, for example `Bitmap/library/packs/<name>.tkrpack`.
- Authored sources and recipes stay in the repository; a pack holds only the finished project files, notices and metadata. Reference images, videos and workbench history are never in a pack.
- The editor build embeds the released packs as one generated module, so every host (VS Code, PWA, a future desktop editor) reads the same bytes with no network. A pack in the repository and its embedded copy are compared byte for byte by a check; a mismatch fails the build. A pack file at or above 2 MiB is not embedded: its manifest entry, size and SHA-256 stay in the module and its bytes ship as a host payload under `dist/content/<pack id>/<path>` (see [Large payloads and deferred delivery](#large-payloads-and-deferred-delivery)).

## `pack.json` (schema version 1)

UTF-8 JSON with exactly these top-level fields. Unknown fields are refused, so a typo cannot silently drop a licence record.

| Field | Meaning |
|---|---|
| `schema` | The text `tkr.content-pack`. |
| `schemaVersion` | The number `1`. |
| `id` | Stable pack id: lower-case letters, digits and `-`, at most 64 characters. It never changes between versions. |
| `version` | `major.minor.patch`. It changes whenever any file byte changes. |
| `kind` | `demo` (a complete game), `library` (one reusable asset family) or `theme` (a curated selection over library packs). |
| `title`, `summary` | Plain-language name and one-sentence description shown in the contents summary. |
| `dependsOn` | List of `{ id, version }`: packs that must be installed with this one. Exact versions only; a missing or different version refuses the selection. |
| `compatibility` | `{ tileSize, actorCell, view, notes }`: the scale this pack was made for (`tileSize` a number or `null`, `actorCell` and `view` like `"32x64"` and `"640x480"` or `null`, `notes` free text). It is information for the creator, not a promise that unlike scales mix. |
| `licences` | List of `{ id, spdx, statement }`. `statement` says who dedicated or licensed the work and under what terms. |
| `sources` | List of `{ id, method, tool, terms, inputs, modifications, licence }`. `method` is `procedural`, `manual`, `ai-assisted` or `imported`; `tool` names the program or service, or is `null`; `terms` links or quotes the tool's applicable terms, or is `null`; `inputs` lists the source material; `modifications` says what was done; `licence` names a `licences` id. |
| `files` | List of `{ path, bytes, sha256, purpose, source }`, one per file the pack writes, sorted by `path`. `source` names a `sources` id. |
| `start` | Only for `kind: "demo"`: the main-file fields the demo sets (`startupPrg`, `initBoard`, `initChar`, `menuPlugin`, `fightPlugin`, `gameOverPrg`, `fightingDisabled`, `packagePlugins`); a field it leaves out keeps the project default. `packagePlugins` is the whole [package list](../../spec/formats/main-file.md#tkr-package-list-extension), in order, not an addition to the default. |
| `state` | Only for `kind: "demo"`: the persisted script-variable keys the content defines, each `{ key, type, meaning }` with `type` `number` or `string`. Other stories (the phone, the quest chain) read these keys, so they are part of the contract, not an implementation detail. |
| `selection` | Only for `kind: "theme"`: an object mapping each **direct dependency id** to the exact subset of that dependency's `files[].path` the theme installs at runtime. The dependency's `Notices/<id>.md` is always added so its licence travels. Paths the exporter strips are refused. |
| `authoring` | Only for `kind: "theme"`: the same dependency-id → path map, but these files are installed into the authoring project for the editor (for example `.tkrpack` prop stamps) and may be exporter-stripped. The runtime ZIP still uses the normal export exclusions. |

Rules that make the data trustworthy:

1. Every `path` is project-relative with `/`, has no `.` or `..` part, no leading `/`, and begins with one of the 14 reserved asset folders in their canonical spelling or with `Notices`. `Main/` is never written by a pack: the main file belongs to the project.
2. `bytes` and `sha256` (lower-case hex, SHA-256 of the file bytes) are checked before the first write. A pack whose file is missing, the wrong size or the wrong hash installs nothing.
3. Every file names a source, every source names a licence, and every licence id used exists. A file without provenance is a refused pack, not a warning, because the production contract forbids labelling missing evidence as cleared.
4. Each pack carries `Notices/<pack id>.md` listing its licences and sources in plain words. It is an ordinary file in `files`, so it is hashed, copied and packaged with the game.

## Catalog (`catalog.json`)

`{ schema: "tkr.content-catalog", schemaVersion: 1, release, packs: [{ id, version, manifestSha256 }] }`. `release` is a version label for the whole set. The catalog is a local list, not a marketplace or updater: an editor update never changes an existing project's copies.

Beside it, `content/payload-index.json` lists the deferred files: `{ schema: "tkr.content-payload-index", schemaVersion: 1, release, files: [{ pack, path, asset, bytes, sha256 }] }`. `asset` is `<pack id>/<path>` under a host's payload root. Every host build copies each named pack file through `tools/content/payloads.mjs`, checking size and SHA-256 first, and fails the build rather than shipping a payload that would fail installation.

## What the installer does

Given a selection of pack ids and a catalog:

1. **Closure.** Add every dependency (and theirs), dependencies first. An unknown id, a missing dependency or a version mismatch refuses the selection and names it.
2. **Write set.** The union of the files, each with its destination path and the packs that supplied it. Two packs that supply the same path with the same hash write it once. The same path with different hashes refuses the selection and names both packs.
3. **Preview.** The packs, the write set and the totals (file count and bytes) are available **before** any byte is read, so a host can show the complete set and its size.
4. **Verify.** Read each file and compare size and hash. Nothing is written when any check fails.
5. **Hand off.** The verified write set becomes a project-creation contribution: its files plus the `start` fields. Destination protection stays with project creation: it refuses an existing file even if the bytes match, refuses folder and file mix-ups, records one history group, writes the main file last and never deletes. A refusal reports every conflicting path and writes nothing.

This story delivers steps 1–5 for **new projects**. Adding a pack or the theme to an existing project, installing the Demo under a chosen folder namespace, separate activation of the Demo's launch settings and explicit version adoption extend this same installer in the offline-catalog story; they must not add a second one. Until then every path in a pack is written at the project root with the pack's own paths.

## Blank stays blank

Project creation offers each pack-backed item as an explicit choice with its contents summary (file count, size and the main-file changes). Choosing nothing writes only the valid empty structure, exactly as before. The Demo is mutually exclusive with the plain starter items that set the same main-file fields (start-up program, start board, first character), because two sources for one field would silently overwrite each other.

## Theme selection

A theme is a curated selection over library packs, not a copy of whole families. Its `pack.json` may carry `selection`:

```json
"selection": {
  "item-icons": ["Bitmap/library/icons/potion-health.png", "Bitmap/library/icons/potion-mana.png"],
  "combat-effects": ["Misc/library/effects/rune-seal.anm", "Misc/library/effects/rune-seal-01.png"]
}
```

Rules:

1. Only `kind: "theme"` may carry `selection`; a library or demo pack that does is refused.
2. Every key is a **direct** `dependsOn` id of that theme; an unknown or non-direct id refuses the selection.
3. Every listed value is a path in that dependency's `files[]`; an unknown path, a path from another pack, or a duplicate path refuses the selection.
4. Dependency versions are still checked and dependencies still install in order. A named dependency contributes only the listed files plus its own `Notices/<id>.md`; a dependency not named in `selection` or `authoring` contributes its full file set as before.
5. Selected files keep their project paths and SHA-256, so references to them do not change. Selection never invents, renames or rewrites a file.
6. A library or demo install unions every file of every selected pack; selection applies only to theme installs.
7. A selection may not name a file the exporter strips (for example `.tkrscn`, `.tkrpack` or a `.spec.prg`); a theme selects playable content, so a selected path must survive export.
8. A dependency requested in full by **any** route wins over a subset: an explicitly selected root, or a dependency edge whose theme does not name that dependency, installs the whole pack. Only when every route is a subset does the plan union those subsets. Root order must not change the write set.
9. A selected `.anm` must include the frame images its frames reference, compared with the same ASCII-folded path rules. A clip whose referenced frames are absent cannot play, so the plan refuses it and names the missing frame.
10. The offline catalog generator runs the same selection checks against the complete catalog before writing; a freshly generated but invalid catalog must fail the freshness gate.
11. A theme may depend only on `library` packs. It cannot curate a demo, so a theme can never drop a demo's launch assets (`start` files); a plan with a missing launch asset is invalid content.
12. Planning never reads file bytes. Animation closure is checked once on the immutable verified snapshots that are handed to the project writer (and by the generator on the bytes it already verified), using the runtime's typed asset resolver: pictures, `.gph`/`.tbm` and indexed `.tst`/`.iso` tile references must resolve exactly as playback resolves them. A wrong-folder basename match is not a match.
13. A selected `.tbm` must contain the tilesets its visible cells reference, and an animated-tile cell's first frame must itself resolve to a tileset, isometric tileset or `.gph`; playback otherwise draws a transparent cell. An animation with only empty frame slots is not playable and is refused.
14. Every theme's **reachable** dependency closure must contain only library packs. A demo explicitly selected by the creator as a separate root is allowed alongside the theme, but a demo reached only through the theme or its libraries is not.
15. The generator checks each planned animation through the selected supplier's own verified `read()` bytes, never through a path map that another unselected pack could overwrite.
16. Tile bitmaps are checked on their visible cells only: the padding row and column are ignored, exactly as playback ignores them. Every selected `.tbm` is checked whether an animation references it or not.
17. The explicit-root exception is only for a Demo. A theme may not depend on another theme even when both are selected; every independently installable catalog entry (Demo, library, theme) must pass the same animation closure in the generator.

## Theme authoring files

A theme can install editor-only documents without putting them in the game package. Its `pack.json` may carry `authoring`, with the same dependency-id → `files[].path` shape as `selection`:

1. Only `kind: "theme"` may carry `authoring`; every key is a direct dependency and every value is a path in that dependency's manifest.
2. `authoring` and `selection` are independent maps. Their selected paths union per dependency; a full route still wins over both. Duplicates are refused at parse time inside one map and deduplicated across the two.
3. Only `.tkrpack` native asset-pack stamp documents are supported by `authoring`. An exporter-stripped `.tkrscn`, `.tkrTst`, `.spec.prg` or other file is refused; `.tkrscn` in particular would be compiled by the exporter and can abort on inputs the theme does not install.
4. Each authoring `.tkrpack` is parsed with the native asset-pack reader on the same immutable verified snapshots handed to the project writer. Every `sources[].file` must use the editor's own `Bitmap/` path rules (no backslashes, absolute paths, `Media/`, `..`, or other outside references), must be present in the final install set, and must decode as an image. Every visual crop must be a positive integer rectangle inside that decoded image. A JPEG source must be used as the whole image and must not use colour-key transparency, matching scene placement; an unparseable stamp, missing atlas, corrupt image, out-of-bounds crop or unsupported JPEG operation refuses the install.
5. Runtime export semantics do not change: the existing exporter still strips authoring paths from the ZIP, and a launch reference still may not name an exporter-stripped file.
6. The generator validates both maps and the authoring stamp closure, and the authoring install is hash-verified like every other file.

## Large payloads and deferred delivery

A pack whose files are large (video, long audio, high-resolution artwork) must not make every editor host pay for them at startup. Before this delivery path, the build embedded every released pack's files as base64 literals in one generated module that the editor imports unconditionally, so a released pack's bytes were parsed by every host before the creator did anything. The title pack measured this: moving its 44 MB MP4 into `content/` grew `packages/editor-model/src/bundled-content.generated.ts` from 10.6 MB to 70.9 MB and the built `tools/browser/editor-web/dist/editor-web.js` from about 25 MB to about 86 MB, for a pack that no wizard item offers.

This delivery path is implemented. A pack file at or above 2 MiB is left out of the startup module, listed in `content/payload-index.json`, copied by each host build to `dist/content/<pack id>/<path>`, precached by the PWA and shipped inside the VS Code extension. The title pack's MP4 (44 MB then, 14 MB since it was trimmed and re-encoded for [#5072](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5072)) is the only file above the threshold: the module grew by about 1.6 MB (its manifest, notice and small files) instead of 60 MB, and the browser editor bundle by the same, not by the media size. The rules, in plain words and then precisely:

1. **The catalog entry stays small.** `pack.json`, the catalog entry and the embedded module carry the manifest, hashes and dependency data, not the large file bytes. Startup work and download size grow with the number of packs, not with their media size.
2. **Bytes are fetched only when a selection needs them.** The installer's plan still reports every file and total size before anything is read. Reading a deferred file happens after the creator selects the pack, through the same `ContentPack.readDeferred(path)` supplied by the catalog, so `planContentInstall` and `verifyContentInstall` stay the only install path and no host grows a second one. A planning preview carries embedded files only; a deferred file is added by the verified contribution.
3. **Verification is unchanged.** A deferred file is compared with its recorded size and SHA-256 before the first write, exactly like an embedded file. A failed fetch, a missing file or a hash mismatch refuses the install and writes nothing; there is no unverified overload.
4. **Offline still works.** Every host that ships the editor ships the deferred payload with it: the PWA lists it in its precached shell, the VS Code package carries it as an extension asset, and a future desktop host does the same. Loading the app the first time may still need the download; after that, creating a project from a released pack works with no network, and an incomplete or corrupt cache is an explicit, recoverable error rather than a silent smaller library.
5. **No runtime `import()`.** ADR 0015 keeps every browser artefact a single-file IIFE bundle. A deferred payload is a same-origin file fetched as data (the existing precedent is `dist/TK-16.sf2`, fetched on first audition and listed in the editor's precached shell), not a dynamically imported module and not an `eval`/`new Function` path.
6. **One address for every host.** The pack manifest names each deferred file by the same project-relative path it writes. The generated payload index maps that path to its asset name, size and SHA-256. It ships in two forms: `content/payload-index.json` for host build scripts, and `BUNDLED_DEFERRED` inside the generated module for the runtime. Each host's build copies the files to its own fixed root, `dist/content/<pack id>/<path>`, and its reader (`createFetchPayloadReader` for the browser, `createExtensionPayloadReader` for VS Code) resolves that root.

The layout is one file per file, under `dist/content/<pack id>/<path>`, copied by `tools/content/payloads.mjs`. The implementation is [#4817](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4817). `RELEASE` is `basic-demo-0.8.0`: the released set changed at `0.3.0` (the title release and the merged terrain pack change), at `0.4.0` (the owner's title theme became the starter-audio library's eighth cue), at `0.5.0` (the project-created packs now record the owner's CC0 direction), at `0.6.0` (the smaller title movie), at `0.7.0` (the home's music), and at `0.8.0` (the complete playable adventure across home, hometown, shop, woodland, clubhouse, and mascot display room). Two byte limits guard the first-visit download: the deferred total in `tools/content/test/payload-index.test.mjs` and the editor's whole offline download in `tools/browser/build.mjs`. The threshold is `DEFERRED_BYTES` in `tools/content/generate.mjs`; crossing it is deliberate, because a big file then costs every editor host at startup.

## References

- [Production contract](starter-contract.md) — reusable library release manifest; offline delivery and safe project ownership.
- [Opening scene contract](opening-contract.md) — the first pack this boundary carries.
- [Packaging and paths](../../spec/formats/packaging-and-paths.md#new-project) — the 14 reserved folders, new-project creation and the main file written last.
- [Guardrails](../../guardrails.md) — G6 licences and provenance, G7 docs first.
- Epic 33 story 33.2 (#4380) owns this boundary; 33.11 (#4389) extends it.
