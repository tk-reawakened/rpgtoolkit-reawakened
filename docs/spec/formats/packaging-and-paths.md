# Project layout, path resolution, PAK archives and standalone EXEs

How a game is laid out on disk, how names inside files are turned into paths, and the two single-file distribution forms.

## The Toolkit folder and a project

```
<Toolkit folder>\              the engine and editor run from here (it is the working directory)
    Main\<name>.gam            main files of every project (outside the projects)
    Saved\                     saved games, created by the engine at start-up
    Game\<Title>\              one project ("projectPath", stored inside the .gam)
        Tiles\  Boards\  Chrs\  SpcMove\  Bkrounds\  Media\  Prg\
        Font\   Item\    Enemy\ Bitmap\   StatusE\   Misc\   Plugin\
```

| Folder | Holds |
|---|---|
| `Tiles\` | `.tst`, `.iso`, `.gph`, `.tan` |
| `Boards\` | `.brd` |
| `Chrs\` | `.tem` |
| `SpcMove\` | `.spc` |
| `Bkrounds\` | `.bkg` |
| `Media\` | music and sound effects |
| `Prg\` | `.prg` |
| `Font\` | `.ttf` fonts; every `*.ttf` here is installed temporarily while the game runs |
| `Item\` | `.itm` |
| `Enemy\` | `.ene` |
| `Bitmap\` | images and `.tbm` |
| `StatusE\` | `.ste` |
| `Misc\` | `.anm` animations |
| `Plugin\` | plugin DLLs (menu, battle, script commands) |

The editor creates all 14 folders for a new project. The project folder name is the game title with `\`, `/`, `:`, space and `.` removed. A new project made from the template gets `startupPrg = start.prg`, `initBoard = start.brd`, `initChar = start.tem`, `menuPlugin = tk3menu.dll`, `fightPlugin = tk3fight.dll` and `menuKey = 13`.

<a id="new-project"></a>
## New project from the editor — Reawakened rule (T-04, story 11.10)

The editor's **New project** wizard writes a project in the **loose-folder form** ([below](#loose-folder)): the folder the author chooses is the project root, the main file sits at `Main/<name>.gam` and the 14 type folders above sit directly in the root. It does not nest them under `Game/<Title>/`. *Reason:* the editor hosts read the type folders directly under the folder they opened ([ADR 0022](../../adr/0022-shared-editor-authoring-contracts.md) D1.1 and "Provider gaps"), the package exporter keeps the main file at `Main/<game>.gam` with the project folder at the archive root, and the stored `projectPath` is ignored in that form.

| Part | Rule |
|---|---|
| Game name | the `.gam` `gameTitle`: one to 100 characters, no control characters. Its **folder-safe form** is the title with `\`, `/`, `:`, space and `.` removed, and it must not be empty. |
| Main file | a file name inside `Main/` (the author may type it with or without `.gam`; the default is the folder-safe form). It has no folder separator, no NUL or other control character, none of the characters `<`, `>`, `:`, `"`, `\|`, `?` and `*`, and does not end in a space or `.`. Names are compared with the [ASCII fold](README.md#paths-inside-files). |
| `projectPath` | `Game\<folder-safe title>\`, the form the 3.1 template stores. Because the editor reads the type folders from the project root unless that `Game/<…>` folder exists, **the wizard refuses a destination that already holds a `Game/<folder-safe title>` folder**. |
| Folders | all 14 type folders are created, empty when no starter content goes in them. |
| Header and settings | minor 9. A new project stores `startupPrg`, `initBoard` and `initChar` **only for starter content the author chose** (below); with none chosen they are empty (an empty `startupPrg` is valid, [package export](#distribution-package-this-projects-own)). Always stored: registered flag 1, `NOCODE`, screen type 1, windowed 640×480, language file `0english.lng`, menu key 13, activation key 32 (as the Example game), mouse cursor `TK DEFAULT` with transparent red, path-finding mode 2, path colour white, movement controls 1 + 4 with the arrow-key scan codes, tile movement, random battles 1 in 20 with an empty enemy list. No input-settings or audio block is written, so the action defaults of [ACT-5](../engine/display-input-audio.md#act-5) apply. |
| Overwrites | **never.** Before anything is written the wizard lists every planned path and compares it, [ASCII-folded](README.md#paths-inside-files), with the destination. **Any existing planned file is refused, even when its bytes exactly match the planned output; an empty file is existing data too.** Folder/file mismatches and the reserved `Game/<…>` folder are also reported by path, and nothing is written. Existing non-conflicting folders are reused. The author removes anything they want gone; the wizard never deletes a file. The check is not atomic — see [below](#the-check-is-not-atomic). |
| Order and failure | per [ADR 0022 D4.2](../../adr/0022-shared-editor-authoring-contracts.md): every destination is checked first, folders are created, starter files are written, and the **main file is written last**; a failure stops, keeps what was written, deletes nothing, names any file the failed write left, and reports written and pending items. No rollback is promised. Since retry also refuses files written by the failed attempt, the author must remove every existing planned file listed as a conflict before trying again. Cancelling at any step writes nothing. |

<a id="the-check-is-not-atomic"></a>
**Accepted host limitation — owner clarification (2026-11-15; #2713).** The wizard refuses every detected existing planned file, even if its bytes already match; empty files are refused too. Folder/file mismatches and the reserved `Game/<…>` folder are also refused before any write. The wizard never deletes files. This is the no-overwrite guarantee.

The check and write are separate host operations, so another program can create a file after the check and before the wizard writes that path; that external concurrent-creation race can result in replacement. The current browser File System Access API has no create-only-if-absent option ([`getFileHandle`](https://developer.mozilla.org/en-US/docs/Web/API/FileSystemDirectoryHandle/getFileHandle), [`createWritable`](https://developer.mozilla.org/en-US/docs/Web/API/FileSystemFileHandle/createWritable)); VS Code's extension API likewise exposes no exclusive create for `workspace.fs.writeFile` ([VS Code API](https://code.visualstudio.com/api/references/vscode-api#FileSystem)). The workflow discloses this limitation and does not claim atomic protection. If a future host API supports true atomic create, the host may use it; a pre-check followed by a write is not equivalent. Issue #2713 records this limitation, not an unmet acceptance blocker.

After a failed write, a file found at that path **cannot be shown to be the wizard's own**, so no cleanup deletes it ([#2712](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2712)). A browser creates a file before committing content, so a failed write can leave an empty file, and a host can leave a partly written one; both are kept, named in the failure, and left for the author to remove. The wizard will also refuse any other files already written by that failed attempt, even when their bytes match; remove all planned conflicts before retrying.


**Starter contents are explicit.** Nothing is copied unless the author ticks it. Each item names what it writes, who made it and under which licence, and whether it is available; an item whose material is not rights-cleared in this repository is **listed as unavailable with the reason and is never replaced by a placeholder**. A host refuses a request for an unavailable item instead of dropping it. The catalogue (the code is `packages/editor-model/src/new-project.ts`):

| Item | Writes | Stored reference | Provenance | Available |
|---|---|---|---|---|
| Start-up program | `Prg/start.prg`, a four-line `mwin`/`wait`/`mwincls` welcome | `startupPrg = start.prg` | written for this project, MIT | yes |
| Empty start board | `Boards/start.brd`, 20×15 tiles, 2 layers, no tiles or background | `initBoard = start.brd` | generated by the editor's board writer, no artwork | yes |
| Empty first character | `Chrs/start.tem`, the character writer's default character with no graphics | `initChar = start.tem` | generated by the editor's character writer, no artwork | yes |
| Built-in menu and battle | nothing is copied | `menuPlugin = tk3menu.dll`, `fightPlugin = tk3fight.dll` (the engine maps them to its built-in `stock_menu` and `stock_battle` packages, [package loader](../engine/rpgcode-package-loader.md)) | this repository's `stock/` packages, MIT | yes |
| Default tiles | `Tiles/starter.tst`, three 32×32 tiles (grass, path and water) | none; choose a brush when editing a board | original geometric art generated by this repository, MIT | yes |
| System programs | — | — | no rights-cleared system programs are shipped beyond the built-in packages | no |
| BASIC DEMO! music and sound effects (id `music`) | the files of the `starter-audio` pack: nine music cues in `Media/music` (eight original cues and the owner's supplied title theme as `title-theme.mid`, byte for byte), eighteen effects in `Media/sfx` and a notice, counted and sized in the wizard | none: it sets no main-file field, so it can be ticked with the Demo or any plain item | the eight original cues and the effects are dedicated CC0 to the extent the project holds rights, and the wizard says only that some source terms were not recorded and points at the copied notice, which says which and lists the cue sessions' unrecorded account terms; the title theme is the owner's own CC0 dedication, recorded in the notice and in the [title contract](../../design/basic-demo/title-contract.md#rights-and-related-work). The Demo's title audio stays in its own pack and no library cue replaces the Demo's chosen music; the library's copy is the same bytes, so a game can reuse the theme without the Demo | yes |
| BASIC DEMO! adventure | the files of the `basic-demo-opening` pack (all six boards: home, hometown, shop, woodland, clubhouse and display room; Rowan and Pip; starting gear, shop stock, three herbs, pendant and mascot; NPCs, pickups and visible enemy encounters; special moves, battle backgrounds and defeat handler; music and sound effects; CC0 art and a notice), counted and sized in the wizard | `initBoard = home.brd`, `initChar = rowan.tem`, no start-up program, built-in menu and battle, `gameOverPrg = game-over.prg`, random battles disabled | released CC0 library scenery, props, icons, effects and audio; archived Hero/Mum/cast/creature art; and original project data/programs (CC0/MIT); the pack's `Notices` file lists each source | yes |

No legacy asset bundle is assumed redistributable: starter material joins this table only with provider evidence.

**Pack-backed items — Reawakened rule (story 33.2).** An item whose material is a content pack ([release manifest](../../design/basic-demo/release-manifest.md)) lists its contents in the wizard before anything is written: file count, total size and the main-file fields it sets. Its files are verified against the pack's recorded sizes and hashes first, and a failed check writes nothing. The same destination rules as every other item apply: existing files are refused, nothing is overwritten and the main file is written last. A pack-backed Demo cannot be ticked together with the Start-up program, Empty start board or Empty first character items, because they set the same main-file fields; the wizard says so instead of letting one silently replace another.

## Resolving names

| Name stored in | Resolved as |
|---|---|
| any asset file (board, character, item, animation …) | `projectPath + <type folder> + name`, e.g. `Game\demo\` + `Boards\` + `town\inn.brd` |
| main file name (command line, save game) | `Main\<name>`, relative to the Toolkit folder, **not** the project |
| save game name | `Saved\<name>.sav`, relative to the Toolkit folder |
| tile reference | see [README.md](README.md#tile-references) |

Paths use `\`. Sub-folders below a type folder are preserved in stored names. File names are case-insensitive (Windows), folded by the ASCII rule in [README.md](README.md#paths-inside-files).

**Generated tile references — Reawakened rule.** A tile reference the editor's scene build generates is the target's path **inside `Tiles\`** (`village\pond.tst1`, or `village\pond.tile-<hash>.tan` for an animation), so an ordinary project root keeps the established `name.tstN` bytes. A reader tolerates one leading type-folder segment ([`stripTypeFolder`](../../../packages/core/src/formats/main-file/layout.ts)), so a target under a sub-folder itself named `Tiles` would lose that first segment and resolve to a different file. The build therefore writes that one case **type-folder-qualified** — `Tiles\Tiles\walls.tst1` for `Tiles\Tiles\walls.tst`, and the same qualification in every `.tan` frame — which strips back to the intended `Tiles\Tiles\walls.tst`. No other reference changes spelling.

**Generated files live with the game that owns them.** A scene in `Game/<game>/Boards/` uses tilesets belonging to that game. The `outputBinding.target` of a tileset in `Game/<game>/` is relative to that game's folder; for a loose project it is relative to the workspace root. Two games can each generate `Tiles/pond.tst` because the files are in different folders. Generated pack images also go in the scene's own `Bitmap/`. Native document and source-art references still use workspace-relative paths.

**Discovering a loose game's owner in the editor — Reawakened rule.** When an editor workspace contains a valid `[folder/]Main/<name>.gam` with an empty stored `projectPath`, the canonical folder containing `Main/` owns that loose game. Thus `Main/quest.gam` declares the workspace root, and `Game/Quest/Main/quest.gam` declares `Game/Quest/`, even when an unrelated `Game/` folder also exists. A non-empty stored declaration keeps the existing declared-folder and loose-folder fallback rules. This editor discovery rule does not change the legacy `projectPath` default, infer an owner from a scene or asset directory, or let an unreadable or invalid main file declare a game.

**Separators — Reawakened rule (R-08).** A reader accepts **both** `\` and `/` in a stored or packaged name (it rewrites `\` to `/` before matching, [README.md](README.md#paths-inside-files)). Our own **distribution package writes `/`**, normalising every entry name, so the archive this project emits is unambiguous and byte-stable. *Reason:* the legacy pak used `\`, but `/` is the ZIP convention and both forms fold to the same path; the reader's tolerance means a legacy pak and ours load identically. The writer's normalisation is `packages/core/src/formats/package/write.ts:171`.

## PAK archive (`.tpk`)

A whole game in one file: a standard **ZIP** archive.

| Rule | Value |
|---|---|
| Main file | stored under the fixed name `main.gam` at the archive root |
| Everything else | every file under the project folder, stored under its **project-relative path with `\` separators**, e.g. `Boards\town.brd`, `Misc\start\start_s.anm` |
| Directories | no entries |
| Not included | `Saved\`, other projects' main files, anything outside the project folder |
| Compression | deflate (method 8), no encryption, no comments, DOS date and time fields 0 |
| Lookup | names are matched case-insensitively; a reader accepts both `\` and `/` (R-08) |

**The archive root is the project folder — Reawakened rule.** A pak holds the **project folder's contents at the archive root** — the 14 type folders sit at the root, their contents not wrapped in a folder named after the project — and the main file is the legacy pak's root `main.gam`. The stored `projectPath` is ignored when playing from a pak (the root *is* the project folder). <!-- OWNER: chose "project folder's contents at the archive root" over "the project folder nested under its own name" because the package resolver keys a reference at the package root (the project folder is the root, AD-5), §1.5 already says a pak embeds `main.gam` inside it, and this project's own writer emits the flat form; §13's one sentence fits both readings and no sample package pins it. -->

When a game runs from a PAK:
- the main file is `main.gam` at the root, and its stored `projectPath` is ignored (treated as empty);
- each file is extracted on first use into a temporary folder (`%TEMP%\TKTemp\…`) that mirrors the 14 project folders, and the folder is deleted when the game exits;
- saves go to the same temporary tree and were lost on exit in the original engine (inferred).

## Loose folder

A directory whose **own root is the package root**: the project folder's contents (the 14 type folders, [README.md](README.md#index)) sit directly in it, together with the main file, **not** nested under `Game/<project>/`. The core performs no I/O, so the host lists the folder's entries; each is a **file**, a **directory** (counted toward the entry limit but never served) or a **link** (**refused**, L23). The stored `projectPath` is ignored just as for a `.tpk` — a package's root *is* the project folder. The folder form is subject to the same limits and path rules as an archive (L22–L26), so a game behaves identically whichever form it arrived in.

## Setup ZIP

A plain ZIP of the `Main/` and `Game/` folders (as the original installer shipped a game), as distinct from a `.tpk` whose root is the project folder. A loader treats it as an archive and finds the main file under `Main/`.

## Standalone EXE

**This project reads this form and never writes it.** It is an *input* format: importing an appended-ZIP legacy game is the only way some of those games load at all, so dropping the producing side is not dropping support. The legacy editor's "Make EXE" copied the engine executable and appended a PAK and a 12-byte trailer:

| Part | Size | Content |
|---|---|---|
| engine | *E* bytes | an unmodified copy of the engine executable (icons may then be patched in place) |
| PAK | *Z* bytes | the ZIP described above |
| trailer: magic | 4 | ASCII `CMP1` |
| trailer: engine length | int | *E* = byte offset where the ZIP starts |
| trailer: ZIP length | int | *Z* |

At start-up the engine reads the last 12 bytes of its own file. If they begin with `CMP1` it copies *Z* bytes from offset *E* to `%TEMP%\temp.tpk` and runs that PAK. The file size is always `E + Z + 12`. There is no checksum or version beyond the magic. If extraction fails the engine shows "This application is corrupt." and continues with normal start-up.

**Trailer rules — Reawakened rule (R-27).** `offsetOfZip` and `zipLength` are little-endian 32-bit integers; a loader requires `offsetOfZip ≥ 0`, `zipLength ≥ 0` and `offsetOfZip + zipLength ≤ fileLength − 12` (L20). Extracting `[offsetOfZip, offsetOfZip + zipLength)` must yield the clean game ZIP. The loader keeps the legacy **leniency**: an appended ZIP that ends **before** the trailer (there are bytes between the end of the ZIP and the trailer) is still accepted, because the original engine only ever read the two lengths. It also handles a self-extracting installer whose ZIP starts partway into the file when a `CMP1` trailer records the offset.

**Toolkit 2 Professional EXEs are refused — Reawakened rule (R-27, L21).** A game exported from Toolkit 2 Professional as one EXE is a small launcher with a compressed payload in a private format: it has no `CMP1` trailer and its data is not a plain appended ZIP, and a self-extracting installer such as `zip.exe` has no trailer either (its ZIP starts behind the launcher at an offset no trailer records). The loader refuses all of these with the "missing `CMP1` trailer" rule (**L21**), and its message tells the player to extract the assets themselves from the original project folder, its Setup ZIP or its `.tpk`. <!-- OWNER: chose to decline importing Toolkit 2 standalone EXEs rather than reverse-engineer their packer, because the same games are reachable through the Setup ZIP, `.tpk` and loose-folder forms and a private compressed payload would be guesswork. --> The evidence is five archived samples (`AMU_Aftermath`, `axeofyulon`, `Firesword13`, `GrandDragonElite`, `LegendofStorm`), none of which ends in `CMP1`, and one archived `zip.exe` whose ZIP starts at offset 24,054; a crawl of the whole archive found no EXE carrying `CMP1`.

## Distribution package (this project's own)

The editor's **"Make package"** (T-70) **writes a distribution package** — a `.tpk`-compatible ZIP, the project folder at the archive root exactly as for a `.tpk`, that differs from a legacy pak in two ways: the main file is kept at its [README.md](README.md#paths-inside-files) path `Main/<game>.gam` rather than the legacy root `main.gam`, and the archive also holds a **`manifest.json`** at the root, next to the game files. <!-- OWNER: chose to keep our main file at its §1.5 path `Main/<game>.gam` (and name it in the manifest) rather than the legacy pak's root `main.gam`, because a legacy pak's embedded main is found by the engine and our package names it in `manifest.json`; a reader that accepts both forms ignores the difference. -->

**Exporter exclusions (12.9, future Reawakened output only).** The distribution-package inventory omits:

* `Saved/` and main files other than the selected `Main/<game>.gam`, as for the PAK input contract above;
* every file whose extension is `.tkrscn`, `.tkrtst`, `.tkrtle`, `.tkrpack` or `.tkrproj`, compared with the package path's ASCII-folded extension (ADR 0019 decision 6, terrain cutover and the [project document](native-project.md#build-run-play-and-packaging));
* every `*.spec.prg` creator test, matched case-insensitively (ADR 0022 D9 and TOOL-5);
* the test runner's helper library at the complete project-relative path `Prg/script-spec/`, matched ASCII-case-insensitively; ordinary game programs and similarly named sibling folders remain package assets;
* the project-root editor-settings directory `.tkr/`, including all descendants: the project's editor settings and saved run setups (ADR 0022 D6.3 and D8);
* the project-root reserved editor-history directory `.tkr-history/`, including all descendants (ADR 0022 D12.7; its name and layout are fixed by D12.10);
* the project-root reserved package-output directory `.tkr-exports/`, including all descendants. VS Code writes in-project package/descriptor pairs there; arbitrary `.tpk` and `.tpk.json` assets elsewhere remain ordinary project data.
* the project-root reserved creator-test directory `.tkr-tests/`, including all descendants: the fixture boards, characters, tilesets and helper programs a creator keeps only for tests (TOOL-5 [test overlay](../engine/rpgcode-tooling.md#tool-5-creator-tests-overlay), entry 11.9). A spec run serves them as an overlay over the project and every other run ignores them.

The editor reserves `.tkr/` for its project settings and run setups, `.tkr-history/` for project-local history, `.tkr-exports/` for packages produced by the editor, and `.tkr-tests/` for creator-test fixtures and helpers; none is a game asset or a second history system. **The exclusions are verified on the produced archive, not assumed from the inventory filter** (ADR 0022 D12.10 item 12): after the distribution writer has produced the archive, the exporter re-reads the entry list of those bytes and refuses the export, writing nothing, if any entry is (ASCII-case-insensitively) under `Saved/`, `.tkr/`, `.tkr-history/`, `.tkr-exports/` or `.tkr-tests/`; is a `Main/` file other than the selected `Main/<game>.gam`; is a `*.spec.prg`; has one of the editor-only extensions above; or is under the helper library's complete project-relative path `Prg/script-spec/`, matched ASCII-case-insensitively. That list is every exclusion above, not a subset. These rules apply to the distribution package this project writes and do not change the legacy `.tpk` PAK input contract. The reserved paths are Reawakened editor conventions and do not alter what legacy packages may contain.

The export workflow resolves the preflight against saved files only and never saves for the author: while any open document
has unsaved or still-buffered edits — a dirty revision, accepted edits a view has not yet handed to the document, or text
the view is still holding — it refuses, naming each document, so cancelling an export cannot commit work the author kept
unsaved. A query settlement may move a view's accepted edits into the document, which then counts as unsaved; nothing is
written to disk. It inventories through the host's project filesystem, and refuses unreadable paths, folded duplicates, a
missing main file, a missing startup file when `startupPrg` is non-empty, or any input the distribution writer rejects
under L1–L19. An empty `startupPrg` is valid and means there is no startup program to include. It presents the inventory and exclusions before output, and writes nothing until the author confirms.

**Detected project links (owner direction).** Tell the author which symbolic link was found. Ask whether to include it only when the host can safely follow it while enforcing containment; otherwise explicitly refuse export. An inventory-review checkbox is not proof of containment. Browser local-directory APIs do not expose links, so browser link detection is not claimed.

**Where the outputs go (owner ruling on #1719).** Packaging in a local editor is a single-user workflow over user-controlled project files, not a security boundary against malicious local processes. The host MUST ask before ordinary overwrites and MUST warn about detected symbolic links, asking consent only where safe following is supported and otherwise refusing. VS Code MUST refuse if either the chosen package destination or sibling descriptor destination is a symbolic link, before writing either output. In-project VS Code outputs MUST be saved directly under the project-root `.tkr-exports/` directory; Save As defaults there. Destinations outside the project folder remain allowed, while other destinations inside the project are refused with instructions to use `.tkr-exports/` or save outside. The exporter creates `.tkr-exports/` only after overwrite confirmation and immediately before the first write. The package and sibling descriptor MUST be emitted as a consistent pair, with the descriptor's `file` naming the package.

* a browser offers ordinary downloads of the `.tpk` and descriptor after inventory review. Browser folder APIs do not expose whether an entry is a link, so browser symlink detection is not claimed; this limitation remains disclosed. The two independent downloads may be renamed on collision, which breaks the pair; tell the author to preserve matching names;
* VS Code offers Save As for the package and writes the sibling descriptor alongside it. By default it chooses `.tkr-exports/` in the project; a different in-project destination is refused, while saving outside the project is allowed. Use the host's ordinary confirmation when replacing existing files. Refuse detected symlinks rather than following them. VS Code workspace filesystem APIs cannot prove immunity to a malicious local process racing a preflight check and write;
* any future hosted/server upload is a separate trust boundary: the server MUST isolate and validate uploaded content itself. This is not a claim that a server exists or a reason to treat browser local-directory opening as an upload;
* other hosts without an output capability report packaging unavailable.

A known limit in the browser: its folder handles are walked one directory at a time, but the browser does not tell the exporter whether an entry is a link to somewhere else on the computer, so the exporter cannot refuse such a link (L23). The inventory lists every file that will be packaged and the author must tick that they reviewed it before either download is enabled; the page warns that a listed file that does not belong to the game means the package must not be used. This is a review control, not host enforcement (tracked in #2498).

**The descriptor version** is entered by the author during export. The current `.gam` format has no game-version field, so the exporter does not invent one or edit the game file to store it.

The manifest is UTF-8 JSON with **exactly three fields**:

| Field | Meaning |
|---|---|
| `schema` | a non-negative integer: the project schema version |
| `main` | the in-package path of the main file, e.g. `Main/demo.gam`; it must name a game file in the archive and must not be `manifest.json` itself |
| `index` | the in-package path of every game file except `manifest.json`, each listed once, in code-unit order |

The `index` order is the **writer's**, so two writes of one asset tree are byte-identical (guard-rail G3); the caller's array order never reaches the file. A reader accepts the entries in any order, comparing them as a set with `main`, and checks that `main` and every `index` entry name a file in the archive and that no game file is missing from `index`; it refuses a manifest with any other field. A legacy package has no manifest and loads without one; only packages this project writes must carry it. The code is `packages/core/src/formats/package/manifest.ts:1-90` and `package/write.ts:281-430`.

<a id="install-descriptor"></a>
## Install descriptor

A package is what a game *is*; the descriptor is what a host needs to **register** it. The exporter writes it beside the
package as `<package>.tpk.json`, a sibling file, because the package's own manifest keeps exactly `schema`, `main` and
`index` and a reader refuses any other field (AD-6). It is data about the package, not part of it: two exports of one
asset tree stay byte-identical, and no reader or writer contract changes.

The descriptor is **UTF-8 JSON with exactly seven fields**:

| Field | Meaning |
|---|---|
| `schema` | a non-negative integer: the descriptor's own schema version, independent of the package's `manifest.schema` |
| `file` | the package's file name, as written, with no directory part |
| `sha256` | the lower-case hex SHA-256 of the package's bytes — the same hash the runner uses as a cache key |
| `size` | the package's byte length, a non-negative integer |
| `gameId` | the identity a library row and that game's settings are keyed by (the `GameId` AD-17 derives in core) |
| `title` | the game's display name, a non-empty string |
| `version` | the non-empty release-version string entered by the author during export; the `.gam` file has no version field |

A host that registers a package validates the descriptor against the file it names — the SHA-256 and the size must
match, or the install is refused with the reason — and stores the six fields in its library registry. **Installing is
registering**: no per-game stub, no executable wrapper and no file association are involved, and an install is not a
save (AD-17's blob areas are untouched).

**Every descriptor value is a proposal of the same standing as the limits below.** No sample game ships a package, so
the field set has no corpus evidence; it is fixed here because a library row needs a shape to key, and it changes only
with this section.

<a id="reawakened-setup-delivery"></a>
## Reawakened setup delivery (T-72)

**T-72 Launcher-based setup (OWNER; ruled 2026-11-25, [ADR 0045 5C](../../adr/0045-visual-source-skin-and-setup-delivery-contracts.md#owner-decisions)).** Give players one unsigned ZIP containing the game package, its install descriptor, and plain-text instructions. The player app installs and removes the game in its library. The ZIP is neither a bundled installer nor the legacy [Setup ZIP](#setup-zip) input.

- **Build and inspect.** The only inputs are the existing 12.9 [distribution package](#distribution-package-this-projects-own) and its [descriptor](#install-descriptor); the setup ZIP is a third artefact, not the editable project or the game package. It contains neither the engine nor excluded project files (saves, history, exports, tests and editor-only files). Show the destination, file list and dependencies before writing. Cancellation writes nothing and never changes the inputs. Stage before replacing an existing setup artefact so failure or cancellation preserves it; name the cause on failure.
- **Install and remove.** A compatible player app's **Install** validates the descriptor's SHA-256 and byte size, refuses a mismatch with the reason, and registers the game inside its library store. Never overwrite another game's data, write outside the library store, or touch saves on install. **Remove** unregisters the game and removes the library's package copy; ask before removing saves and never delete outside the store. Both operations are idempotent. Setup runs no installer scripts, requires no elevated privileges, and downloads nothing on the recipient's machine.
- **Host limits and signing.** The browser editor can build and download the ZIP but does not install or sign it; say so rather than emulating an installer. A web player with the required library operations can be the recipient. VS Code defaults to `.tkr-exports/`, under the package destination rules above. A host without output capability reports setup unavailable. Nothing is signed: the descriptor's SHA-256, published beside the ZIP, is the integrity check, not authentication of the publisher. Native standalone installers, targets, signing and notarisation require a separate owner decision; 14.6 neither builds nor promises them.

**VS Code filesystem limit.** The exporter stages the new ZIP and holds the previous archive beside it before replacing it. If a failed replacement cannot restore the original path, the error identifies where to recover the old ZIP. Renames request no overwrite, but a provider may check the destination separately from the move; do not edit that destination from another program during export or recovery ([#3632](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3632)).

## Untrusted-package limits (L1–L26)

Every package form is **untrusted input**, so a loader bounds what a package can make it spend — bytes in, entry count, declared and actual sizes, compression ratio, path shape and the appended-EXE trailer — before it allocates or parses anything, and treats a nested archive as an ordinary file (L14). Every rejection **names the rule it hit**, so a failure, a code comment or a review finding can cite one row. The loose-folder rows (L22–L26) restate the archive rows rather than widening them, so both forms accept and reject the same games. The limits are enforced in `packages/core/src/formats/package/limits.ts:1-40`.

**Every value is a proposal — Reawakened rule.** The numbers come from a 134-file, 6.3 MB corpus of two sample games plus `fflate`'s documented behaviour; no sample ships a package, so the package numbers have no corpus evidence at all (the corpus only bounds the assets inside a package: largest file 430,086 bytes, max path depth 4 segments, max relative path 59 characters, max basename 47 characters). Change a value and its row together. <!-- OWNER: chose to make the discovery report's proposal values the spec's normative L1–L26 table because the code already enforces exactly these numbers under these ids, no sample package exists to measure them, and giving them ids is what lets a failure, a comment and a review finding cite one row; if you want a different value, it is a one-line change here and in `limits.ts`. -->

| # | Rule | Value |
|---|---|---|
| L1 | Max compressed input (the whole file, before parsing) | 256 MiB (268,435,456 bytes) |
| L2 | Max entries (files + directories) | 10,000 |
| L3 | Max single entry uncompressed size, checked before inflating | 64 MiB (67,108,864 bytes) |
| L4 | Max total uncompressed size (sum of declared sizes) | 512 MiB (536,870,912 bytes) |
| L5 | Max per-entry compression ratio (uncompressed ÷ compressed) | 100:1 (zip-bomb guard) |
| L6 | Max path length, UTF-8 bytes with `\` normalised to `/` | 256 |
| L7 | Max path depth (segments) | 16 |
| L8 | Max basename length (UTF-8 bytes) | 128 |
| L9 | Path escape (zip-slip) | reject an absolute path, a drive letter (`X:`), a `..` segment, a NUL, or a path that names nothing |
| L10 | Case-insensitive duplicates | reject two entries that differ only by case or separator |
| L11 | Encrypted entries (general-purpose flag bit 0) | reject |
| L12 | Compression methods | only 0 (stored) and 8 (deflate) |
| L13 | ZIP64 records (EOCD64 locator or `0xFFFFFFFF` sentinel) | reject |
| L14 | Nested archives | opaque: a nested `.zip`/`.tpk` is a file, never opened (nesting depth 0) |
| L15 | End-of-central-directory search window | last 65,557 bytes (22-byte record + 65,535-byte comment) |
| L16 | Declared size, before inflate | reject a declaration above L3 (defence in depth: L3 already refuses every entry that would reach it) |
| L17 | Declared vs actual size, after inflate | reject when the inflated length differs from the declared size |
| L18 | CRC-32 | verify the decoded bytes against the header's CRC-32 |
| L19 | Local-header / central-directory consistency | reject when name, method, compressed size or uncompressed size disagree; the same rule covers a corrupt central directory or end-of-central-directory record |
| L20 | Appended-EXE trailer validity | require `offsetOfZip ≥ 0`, `zipLength ≥ 0` and `offsetOfZip + zipLength ≤ fileLength − 12` |
| L21 | Appended-EXE trailer present | the last 12 bytes must start with `CMP1` |
| L22 | Loose folder: entry count | same as L2 |
| L23 | Loose folder: symlinks and reparse points | reject |
| L24 | Loose folder: total size | same as L4 |
| L25 | Loose folder: per-file size | same as L3 |
| L26 | Loose folder: path rules | same as L6–L10 |

## Example

[../examples/files/example_game.tpk](../examples/files/example_game.tpk) is a PAK of the complete example game; [../examples/listings/standalone_trailer.txt](../examples/listings/standalone_trailer.txt) shows the trailer of [../examples/files/standalone_layout.exe.bin](../examples/files/standalone_layout.exe.bin), which uses placeholder bytes instead of a real engine.
