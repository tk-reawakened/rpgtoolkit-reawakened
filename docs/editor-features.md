# RPG Toolkit 3 — Authoring Toolset: Feature Inventory

> **Purpose.** This describes what the legacy editor (RPG Toolkit 3.1.0's "Toolkit" application) let authors do, in **feature terms**, so a rebuild can offer equivalent workflows. It describes no code and assumes no UI technology. The files each tool produces are in [spec/formats/](spec/formats/README.md). The runtime behaviour they configure is in [spec/engine/](spec/engine/).
>
> IDs (**T-xx**) are referenced by [architecture-options.md](architecture-options.md).

---

## 1. Workspace & project management (T-01 … T-09)

**T-01 Multi-document workspace.** One window holds many editors as tabs. Several files of the same type can be open at once. Only one **project** (game) is open at a time. The title bar shows the editor type, file and project.

### Focused editor actions

The workbench command palette offers the focused editor's tools and actions, labelled with the editor kind. Switching or closing that editor removes its commands; opening the palette retains the last editor focus. Split views target only the most recently focused editor. Commands invoke the same action as the editor control and respect its current disabled/read-only state. An editor that declares its commands ([adding a command](editor-ecosystem/commands.md)) lists them under their own names, whether or not their buttons are visible, and a disabled command shows why it is unavailable; a focused panel outside the editor tabs, such as History, lists its commands the same way. Actions inside collapsed editor sections remain searchable and reveal their section when invoked. Data choices such as individual pixels, tiles and asset-list entries are not commands. Select fields offer a command that reveals and focuses the field for keyboard selection. Arrow-key navigation keeps the highlighted palette result scrolled into view and announces it as the search field's active option; typing focus remains in the search field.

A shared Save button and Ctrl/Cmd+S command save the focused editor through its existing save flow, including pending edits and conflict handling. It is disabled when the editor cannot save. Save All remains a separate command. Standalone editor mounts retain their own Save control. General file-watching and external-change explanations belong in [Saving and external file changes](help/saving.md), available from Help and the command palette, rather than persistent editor banners. Actual conflicts, read-only states and save failures remain visible where they require attention.

The board's tools, history and view controls use compact icons in one wrapping strip alongside the current layer. Each icon has an accessible name, a tooltip on hover and keyboard focus (including its shortcut), a visible focus indicator and a non-colour-only selected state. Layer visibility is a disclosure so the canvas stays prominent. The board heading, cell dimensions and layer count share its row instead of occupying a separate row above the tools. Existing keyboard and document semantics remain unchanged.

**T-02 Docked side panels.**
* **Left:** tools for the active editor.
* **Right:** project file tree, a "new editor" launcher, a **tileset browser** that lists the tiles of the last-opened tileset and feeds the active editor (or opens a tile editor when nothing else is active), and, when the board editor is active, the **board object inspector**.
* The panels can be shown, hidden and resized.

**T-03 Project file tree.** Lists everything under the project folder. Double-click opens a file in the right editor, or in the OS default application for non-Toolkit files. Context menu: open, rename, delete, refresh, collapse all, and "select into board editor" (load an animated tile as the board brush).

### Reawakened rules for the editor frame (story 11.30)

The browser editor's frame follows the [design language](design/editor-design-language.md#where-things-live). The header holds the project menu (named after the project: **Package Game…**, **Project Recovery…**), the ☰ application menu, file and command search, Save and **Save All**, and **Run** with its setup chooser beside it. The status line reports what just happened (opened, saved, a problem); a session copy says that its changes stay in memory.

The left navigator shows either **Game** (the game's parts by what they are) or **Files** (folders and files as on disk), switched at its top. Switching keeps each list's open folders, groups and selection, and the choice is saved with the layout. Beside the switch are the **New** menu (New Board…, New Animation…, New Program…, New Font…), **Refresh Project Files** and **Collapse All Folders**. In the Files list, Enter opens the selected row, F2 renames it and Delete deletes it (after asking); the same actions and **Import Board as Scene…** are on the row's right-click menu. Every one of these is a command in the palette ([adding a command](editor-ecosystem/commands.md)); one the host does not offer is shown disabled with the reason.

**T-04 New project wizard.** Name the game. Create the main file and the standard folder tree. Optionally copy a starter kit (default tiles, character, start/system programs, menu and battle plugins, music pack).

**T-05 Reserved folders & relative paths.** Each asset type has a folder ([paths inside files](spec/formats/README.md#paths-inside-files)). Pickers save links relative to that folder, including subfolders. Choosing a file from **outside** the project copies it into the right folder automatically.

**T-06 Save / save as / save all / close.** Unsaved-change tracking per editor.

**T-07 Test run.** Launch the current game in the engine from any editor. Programs can be test-run on their own (T-41). *Reawakened:* a **▶ Run** button in the workbench header runs the game or a saved launch setup; the game shows in a **Running game** tab. Setups are kept in the project's `.tkr/launch.json`, shared with every host ([ADR 0022 D8.7](adr/0022-shared-editor-authoring-contracts.md#d8--launches-and-run-snapshots)).

**T-08 Preferences.** Editor background image, splash screen and tip-of-the-day toggles, UI language (only English shipped), syntax colours, board-editor colours and behaviour.

<a id="t-09-onboarding--help"></a>
**T-09 Onboarding & help.** The nine-step **First board tutorial** and **Tip of the day** open from Help in the browser workbench, from the browser welcome page, or from the RPG Toolkit commands in the VS Code command palette. The guide stays open alongside the editor. Close it and return to the last step, or restart it; progress and **Show a tip when the editor opens** are separate user preferences that do not travel with the project. A tip changes with the UTC day and can still be opened manually after turning off startup tips. The guide covers project creation with the opt-in original starter tiles, making a board, painting with the pointer or keyboard, saving the board and main file separately, and comparing the board picture, **Test board** and a normal game run. Contextual F1 help, the searchable RPGCode quick reference, the RPGCode authoring guide and **What's New** remain separate.

While Help is open, use its controls or the command palette for the available actions: **Previous step**, **Next step**, **Restart tutorial**, **Close help**, or **Show a tip when the editor opens**. In VS Code, the automatic tip appears as a notification without opening another editor; choose **Tip of the day** to open the full tip and its setting.

If the browser does not expose user storage, Help says the guide position and tip preference last only for the current page. If a preference write is refused, Help shows the error and keeps the previous value.

### Reawakened rules for the new-project wizard (story 11.10)

These rules settle what T-04 and T-05 leave open. The layout, stored fields, catalogue and overwrite rules are in [packaging and paths](spec/formats/packaging-and-paths.md#new-project).

* **The questions.** Game name, main file name (suggested from the name), the starter contents to copy (none ticked by default) and the destination folder. The browser host shows them as one form; VS Code asks them one at a time with its own input boxes and pick lists. Both make the same project from the same answers.
* **Explicit starter contents (T-04).** Each starter item says what it writes, its provenance and licence, and whether it is available. Unavailable items are listed with their reason and cannot be chosen; nothing is substituted. A blank project, with no starter contents, is valid and opens.
* **Destination and overwrites.** The destination is chosen through the host's folder dialog and becomes the project root. Before writing, the wizard refuses every detected planned file, even if its bytes match; empty files, type mismatches and a reserved `Game/<…>` folder are refused, and nothing is written. Existing non-conflicting folders are reused. The check and write are separate host operations, so an external program can create a file between them and the wizard may replace it; this race is disclosed in the [normative contract](spec/formats/packaging-and-paths.md#the-check-is-not-atomic). Cancelling any question, or dismissing the folder dialog, writes nothing.
* **Failure.** Folders and starter files are written first and the main file last ([ADR 0022 D4.2](adr/0022-shared-editor-authoring-contracts.md)). A failed creation keeps what it wrote, reports written and pending items, does not delete leftovers whose ownership cannot be proved, and says the author must remove any leftover before retrying. Any files already written by the failed attempt are also refused on retry, even if their bytes match; remove the planned files in the conflict list before trying again.
* **Opening (T-05).** A created project opens its main file in the editor. Every stored reference resolves through the reserved folders: `start.prg` to `Prg/start.prg`, `start.brd` to `Boards/start.brd`, `start.tem` to `Chrs/start.tem`.

---

## 2. Main file (game settings) editor (T-10 … T-14)

**T-10 Project settings.** Game title, project folder, joystick on/off, cursor move/select/cancel sounds, keyboard and/or mouse movement, diagonal movement, and **per-direction key bindings** for all 8 directions (captured as physical keys).

**T-11 Startup.** Initial board, initial character, start program, game-over program, run-time program and its key, **extended run-time keys** (a table of up to 50 key → program pairs), menu key, activation key, movement style (tile or pixel, plus pixel-push), game-speed slider (−4…+4), mouse cursor (default, none, or custom image or tile with hot spot and transparent colour), and default pathfinding heuristic (axial, diagonal, vector).

**T-12 Fighting.** Enable or disable battles globally. The random-encounter **enemy pool** (enemy file + skill level per row). Encounter type (random 1-in-N, or planned every N steps). Optional custom battle program instead of the built-in system.

**T-13 Graphics.** Colour depth, windowed or full-screen, resolution (presets or custom), FPS in title bar, debug drawing of board vectors, sprite vectors, the player's path and destination (with colours).

**T-14 Plugins.** Add or remove extension plugins (with a description shown on add). Choose the menu plugin and the battle plugin.

---

## 3. Board editor (T-20 … T-35)

The most important tool. A board is edited on a zoomable, scrollable canvas, with an object inspector and a properties page.

**T-20 New board dialog.** Start blank or from an existing board as a template. Choose the coordinate system (2D, iso stacked, iso rotated, with or without pixel coordinates). Set width and height in tiles (pixel size shown), layer count and background image. Remembers last settings and can be skipped.

**T-21 Canvas navigation.** Scroll tool, mouse-wheel scrolling (middle click toggles axis), a zoom tool, Ctrl+wheel zoom (fixed zoom steps), grid toggle.

**T-22 Layer control.** A current-layer selector. A visible-layers list (B = background image). "Show only current" and "show all" shortcuts. The current layer cannot be hidden.

**T-23 Object modes.** One mode is active at a time, with keyboard shortcuts: **Tiles, Vectors, Programs, Sprites, Images, Shading, Lighting** (plus Scroll and Zoom). Each mode reuses a common tool set:

| Tool | Tiles / Shading | Vectors / Programs | Sprites / Images / Lights |
|---|---|---|---|
| **Draw** | paint the current tile/shade; a tile bitmap stamps its whole grid | click to add points; right-click closes; Ctrl+right-click leaves open; Shift snaps to axis/diagonal; Ctrl inverts grid snapping; Alt+click deletes a nearby point, splits a nearby segment, or resumes drawing | click to create a default object |
| **Select** | grid-aligned rectangle; drag moves (cut/paste), Ctrl+drag copies | click selects the nearest vector; drag-box selects points; drag moves them; Del deletes points; Z subdivides segments; X resumes drawing from an end point | click selects; drag moves (grid-snapped in tile coordinates) |
| **Flood** | bounded flood fill (recursive mode available for very old OS quirks) | — | — |
| **Erase** | erase tile/shade | — | — |
| **Rectangle** | hollow, or filled with Ctrl (not in iso-stacked) | creates a closed rectangle (rotated for iso) | — |
| **Dropper** | pick tile/shade from the board | — | — |

"Near" means within about 16 px.

<a id="t-24-selected-brush"></a>
**T-24 Selected brush.** The retained-context browser lists `.tst`, `.iso`, `.gph`, `.tan` and `.tbm` sources. Press **L** from the focused board cell to focus the browser. Selecting a tile or animation chooses a brush without painting; the board's explicit paint action changes only the active board. Selecting a tile bitmap chooses a **whole stamp brush**: the selection names the `.tbm` file and carries its size in tiles, so the Draw tool can stamp the whole grid ([T-62](#t-62-tile-bitmap-editor)). Choosing a stamp changes no file and paints nothing, and a board's single-cell paint action ignores a stamp. **More actions → Edit tile artwork** opens a regular `.tst` in the tileset artwork editor at that row's tile (story 13.1); the tile is chosen in the editor only, so opening it changes no file or board, and returning to the board shows the saved artwork. **Edit tile bitmap** opens a `.tbm` in the tile bitmap editor. Animated tiles, single pictures and isometric tilesets have no editor yet, so their action is shown unavailable.

<a id="t-25-auto-tiler"></a>
**T-25 Auto-tiler.** With an *auto-tile tileset* loaded and auto-tiling switched on, painting picks each tile automatically from its 8 neighbours. Corners only count when both adjacent edges are filled (standard "blob" rules), giving about 50 variants laid out in a fixed order in the auto-tile set. Neighbouring tiles re-evaluate when you paint. A rebuild must reproduce the variant ordering to stay compatible with community auto-tile sets. The naming rule, the 52-slot tile table and the reshape rules are in [spec/editor/autotiling.md](spec/editor/autotiling.md), a clean-room behavioural description, with an example set and board. **Owner direction (2026-11-26):** this is editor-only behaviour, so the Reawakened editor may make autotiling friendlier than the original, and it does. What is kept is the ability to use and import original sets: a set is recognised by its file name starting with `AUTOTILES_` in any letter case, in any sub-folder, loading as a `.tst` or `.iso`, and its tiles follow the 52-slot table. Boards need no import step, because they store ordinary tile references and nothing marks them as autotiles.

* **Switch and state.** The **Autotile** button (shortcut **A**; the original used H, which Reawakened already uses for the Scroll tool) toggles autotiling for that board editor only, starting off, and is not saved. While on, the page says so, and says what Shift does: with Shift held, only cells of the set being painted reshape, and erasing or painting an ordinary tile reshapes nothing, as in the original.
* **What it changes.** Draw and Erase, and also **Fill and Rectangle**, which the original refused. Each edit seeds or clears its cells and reshapes the 3 × 3 cells around each (5 rows × 3 columns on a stacked isometric board) on the current layer, by the table, the corner rule and the board-edge rule. The whole stroke and every reshaped neighbour is one undo step. Tile bitmap stamps are placed as stored and reshape nothing. Cells of another autotile set inside that neighbourhood are reshaped within their own set; ordinary tiles, empty cells and other layers stay as they are.
* **Marking a set.** In the tileset browser, **Use this set's tiles in the legacy 52-slot order** marks any tileset as using the table without renaming it; the mark follows the selected brush, is not saved in any file, and can be cleared.
* **Warnings, never refusals.** With autotiling on and an ordinary set chosen, the page says the set is not an autotile set and paints it as an ordinary tile. A square set on an isometric board, or the reverse, is named. A set with fewer than 52 tiles names the shapes it cannot draw, the original drawing those as blanks without a word; the browser shows them as gaps.
* **Preview.** For a recognised or marked set the browser draws the 47 shapes in table order from the set's own tiles, each labelled with the links it must show, so wrongly ordered art is obvious. Nothing can check the art automatically.
* **Native terrain.** Native terrain stays on the existing scene terrain provider and the built-in neighbour matcher; this entry adds no second schema and no second resolver. The scene terrain view lists each terrain's authored rules, how many of its neighbourhoods (16 for four neighbours, 47 for eight) have a tile, the neighbourhoods that have none, and why the matcher would refuse the recipe, using the matcher's own reduction. A painted neighbourhood with no tile is reported by the scene build, and the view changes nothing. Native rule roles are not the legacy 52-slot order, and a generated native set is not an original-format set; exporting one as an original `AUTOTILES_` set is entry 27.

**T-26 Object inspector (right panel, one tab per type).**
* **Vectors:** list by index and editable **handle**. Type (solid, under, stairs, waypoint). Closed flag. Under-vector options (include background, all layers below, frame intersect). Layer. Stairs target layer. Re-order the slot index. Editable point table. Show/hide. Delete.
* **Programs:** list by index and file/inline code. Program **file or one line of inline RPGCode**, with browse and open buttons. Layer. Step-on or key-press. "Trigger every N px". "Stops movement". **Run once**. Run-if `var == value`. Then set `var = value`. Point table.
* **Sprites:** item file with browse and open. Location (tile or pixel, bottom-centre anchor). Slot index. Override activation program. Override multitask program. Step-on or key-press. **Show when board loads if** `var == value`. Run-if and then-set conditions.
* **Images:** file. Top-left pixel location. Layer. Transparent colour picked by clicking the image on the canvas.
* **Lighting:** cast-onto layer. A light list with type (elliptic spotlight, gradient, clipped gradient). Per-node colours. **Convert to shading…** (bake): a review step shows the cells affected and a preview, and **Apply conversion** or **Cancel** (or Escape) decides it; Cancel changes nothing, Apply is one undo step. Delete. Current-shade RGB (−255…+255) with a grey slider and a zero button.

**T-27 Board properties page.** Directional links N/S/E/W (board or program). Background image, colour and music. **Board threads** list (add, remove, open). Dimensions (read-only; coordinate system shown). **Board constants** list and **layer titles**. Battle settings (enable, skill level, background). Disable saving. Enter program. Board ambient RGB.

**T-28 Clipboard & undo.** Multi-level undo/redo of the main operations. Copy, cut and paste of tile/shade regions and of whole vectors, programs, sprites and images (not partial point sets or lights). Select all. The Reawakened rules are in [the board clipboard](#p1-board-clipboard).

**T-29 Player start location.** Click to set it (snaps in tile coordinates). It is drawn as a cross with a layer label, either on the initial board only or on every board (a preference). "Set as initial board" writes the current board into the main file.

**T-30 Coordinate upgrades.** The board surface and workbench offer reviewed, one-way conversions **iso-stacked → iso-rotated** and **tile → pixel coordinates**. The stacked conversion previews its stored-grid mapping and moves every tile and shade cell to the destination cell with the same board-pixel location. Vectors, program regions, sprites, images, lights and the player start already store board-pixel positions, so their coordinates remain unchanged. Tile → pixel changes the coordinate-unit flag only: board object positions are already pixels, and script literals are never rewritten. Accepting a conversion applies one undoable edit to a new board copy; the source remains unchanged.

**T-31 Legacy board upgrade.** The board surface and workbench offer a reviewed, explicit upgrade from supported minor-2/minor-3 pre-vector boards to the minor-4 vector layout: tile types become vectors, tile programs become program regions, per-tile RGB becomes a shading layer, and positions become pixels. The preview shows the converted content and warnings before creating a new board copy; the original is retained. A pre-vector board whose coordinate mapping is not specified (including rotated layouts) is refused rather than guessed.

### Reawakened rules for explicit board upgrades (story 13.15)

The browser workbench exposes board-surface actions and command-palette entries for **Convert active board from iso-stacked to iso-rotated…**, **Convert active board from tile to pixel coordinates…**, and **Upgrade a pre-vector board…**; VS Code exposes matching commands. Coordinate conversions preview the resulting board and apply as one undoable edit on a new copy. The legacy upgrade previews converted tiles, vectors, programs, shading, objects and warnings before writing the copy. Each copy stays within the source game's `Boards/` root. Both hosts reject case-insensitive destination collisions and recheck pending edits and source bytes after the destination dialog and immediately before creation. Reopen the created copy in the board editor or run the saved project to inspect the result. Script literals are preserved.
**Destination creation (OWNER; 2026-11-24).** Use exclusive creation where the host supports it. Where it does not, the workflow may proceed only with a visible single-user, non-atomic warning and an immediate collision recheck; another process can still create the path before the write, so the host may replace that external file. Same-editor upgrades to a colliding case-folded destination are serialized. Do not claim this fallback is race-free.

**T-32 Export image.** The current view (as displayed) or the **entire board**, without editor overlays and with optional sprites, images and shading, saved as PNG, JPEG or BMP.

**T-33 Board editor preferences.** Object colours, "revert to Draw after flood", show vector point indices, recursive flood, show the new-board dialog, start-location display rule.

**T-34 Vector display.** Each vector type has its own colour: solid white, under green, stairs blue, program yellow, waypoint pink. The selected object is highlighted (thick outline or bounding box). Each type can be shown or hidden.

**Board guide preferences (Reawakened).** Show vector point numbers labels visible vector vertices in stored order, starting at 1 to match the inspector. The vector colour applies to untyped vectors; solid, under, stairs, waypoint and retained deprecated vectors keep their distinct colours. The program colour applies to trigger outlines. The item colour applies to the outlines of placed items (called sprites in the board file), with or without artwork. The player start marker colour applies to the cross marking where the initial character starts; it does not colour placed items or the character art. Selection, focus, and missing-art cues remain distinct. These preferences update the legacy board editor's guides only; they do not edit the board, change undo, or alter game rendering.

**T-35 Sprite/image placeholders.** Objects with no graphic draw as 32×32 placeholder squares. Items with graphics show their south-facing rest frame.

### Inspect a board while keeping the map visible

Choose **Inspector** to show the selected object or **Board settings** to see the board’s properties without leaving the map. The shelf follows the board you are using. To compare boards in the browser, choose **Split editor**. Two views of the same board can have different selections and zoom, but share one Save and undo history.

VS Code uses its own editor groups. To put the inspector beside the board, open **View: Move View** in the Command Palette, select **Board Inspector**, then **New Secondary Side Bar Entry**.

### Import a legacy board as a native scene (story 12.16)

To edit a legacy board as a native scene, choose **Import as Scene…** in the board editor. For an older board that the legacy editor cannot open, select the `.brd` in the browser editor’s Files list and choose **Import Board as Scene…** from its right-click menu or the command palette, or use **RPG Toolkit: Import board as scene…** in VS Code’s Command Palette.

Save or discard any pending board edits first. Review what the converter found and where it will write the scene. Import creates and opens a new `.tkrscn` beside the board; it does not change the original `.brd` or the game’s links. Edit the scene normally. The first build that would replace the board asks separately and keeps the preceding board in history before writing.

See [the native scene import contract](spec/formats/native-scene.md#import-from-a-board-to-a-scene) for supported locations and refusal cases.

### Edit reusable collision and place pack assets (story 12.17)

Use **Open tile source** or **Open pack source** from the native scene editor to edit the original asset. An open solid barrier can stop a player at a fence rail without blocking the whole tile. A closed walk-behind region lets the player pass behind the artwork but does not stop movement. A tile's points are relative to its top-left corner; a pack asset's points are relative to its anchor. The source editor shows both kinds of shape over the artwork.

A native tile can use a crop from an ordinary picture or a named region in a saved `.tkrart` source. For a managed sample, the geometry editor resolves its source, frame ID and region ID through the bounded artwork-preview pipeline and shows that region's actual pixels and dimensions, with the crop's top-left at the tile's origin. It does not show the whole artwork canvas, resize the crop, or assume a 32×32 legacy tile. For an animated tile, this geometry view previews the first authored cel.

While a managed preview is loading, unavailable or invalid, show the reason and leave its picture bounds unknown. Remove any previous sample's pixels and bounds immediately when its reference or asset revision changes; a late result must not restore them. A convenient grid extent is navigation space, not an invented picture frame. Geometry remains editable when preview is unavailable, including on a host without bounded project reads. Opening the view, refreshing assets and editing geometry never publish pixels or replace the managed source/frame/region references.

Choose a pack asset and place it on the scene. Move, copy or delete it as one object, or use **Open placement source** to edit its shared asset. A copy gets its own placement ID but keeps its link to the pack. Saving the source changes the linked placements the next time the scene is built; it does not rewrite the scene. The `.brd` output is generated, not the place to edit these records.

See [tile geometry](spec/formats/native-tile.md#geometry-and-program-activation) and [pack placements](spec/formats/native-scene.md#pack-placements).

### Reawakened rules for the P0 board canvas and tile tools (story 12.10)

These rules settle what T-20 to T-24, T-28 and T-33 leave open for the first editable board canvas. They apply to the three coordinate layouts of [board.md](spec/formats/board.md#coordinates): top-down (`coordType` 0), iso-stacked (1) and iso-rotated (2), each with or without the pixel-coordinate flag 4, which changes no tile geometry.

* **Cells and snapping.** Every tool works on the board's stored grid ([board.md](spec/formats/board.md#vector-layout-minor-4-and-later)): column `x` and row `y` counted from 0, on a layer counted from 0. A pointer position is snapped to a cell by the layout's own conversion ([coordinates](spec/formats/board.md#coordinates)): `floor(px / 32)` and `floor(py / 32)` for top-down, the nearest diamond centre for iso-stacked (`|dx| + 2·|dy|`, a tie keeping the upper row), and the closed form for iso-rotated. Pixel positions are board pixels, so panning and zooming never change which cell a board position names. A cell is **on the board** when its stored column and row exist and, for iso-rotated boards, its diamond centre lies inside the board's pixel size ([board pixel dimensions](spec/formats/board.md#board-pixel-dimensions)); the rest of the iso-rotated square grid is stored but has no place on the picture, so no tool reads or writes it.
* **Navigation is not editing.** Pan, wheel scroll, zoom (fixed steps 25 %, 50 %, 100 %, 200 %, 400 %, 800 %), the grid toggle, the current layer, layer visibility and selection never create an edit, never make the document dirty and are never undone. Wheel scrolls up and down, Shift+wheel (or a middle click, which toggles the axis) scrolls across, and Ctrl+wheel changes the zoom step around the pointer.
* **Layers.** The current layer is always visible. The visible-layers list also holds the background image (`B`). "Show only current" hides every other layer and the background; "show all" shows them all. Hiding changes only the picture the editor draws, never the file.
* **One gesture is one edit.** A drag with Draw or Erase, a flood, a rectangle, a stamp, and a move or copy of a selection each become one `set-tiles` command, so one Undo takes back the whole gesture and Redo puts it back. A gesture that changes no cell makes no edit.
* **Tools.** Draw paints the brush tile (or, for a whole tile bitmap brush, the stamp). Erase puts the empty cell. Dropper copies the tile under the pointer into the brush and changes no document. Flood replaces the connected cells that hold the same tile as the start cell, on the current layer; two cells are connected when their diamonds or squares share an edge (top-down and iso-rotated: the four neighbours in the stored grid; iso-stacked: the four staggered neighbours, which are `(x, y±1)` and `(x+1, y±1)` on even stored rows and `(x−1, y±1)` and `(x, y±1)` on odd ones). With the preference "Flood fill across layers" the fill also continues to the same cell on every other layer that holds that tile. With "Return to Draw after a flood fill" the tool returns to Draw afterwards. Rectangle is hollow, or filled with Ctrl held when it is finished (the release or the second Space), over the cells between two corners: the rectangle of the stored grid on a top-down board (a rotated rectangle on an iso-rotated board), and the rectangle of the picture on an iso-stacked board, whose stored rows are staggered, meaning the cells whose centres lie between the two corner cells' centres, with the covered cells that have a neighbour outside it as its edge. **Reawakened rule:** the legacy table in T-23 withholds Rectangle from iso-stacked boards; Reawakened offers it there so both isometric layouts have the same tools. Select takes a grid-aligned rectangle of cells on the current layer; dragging inside it moves the tiles, and Ctrl+drag copies them. A move or copy whose destination would leave the board is refused whole.
* **Stamps.** A tile bitmap (`.tbm`) chosen in the browser stamps its whole grid: its drawn cells ([tiles.md](spec/formats/tiles.md#tile-bitmap-tbm), the padding row and column excluded) are placed with the clicked cell as the top-left, in the stored grid, together with each tinted cell's tint, in one edit. An empty stamp cell leaves the board cell as it is. A cell's tint (field 5b, added to the tile) is placed as board shading ([board.md](spec/formats/board.md#tile-shading)): the cell's tint **on the stamped layer** becomes the stamp cell's tint, whatever shading the cell had, and the tint of every other layer stays as it was. The board stores shading per cast layer (field 9a is "the top board layer the shading is cast onto": a shade cast onto layer `n` tints layers 1…n), so the tint of one layer alone is two shade records: `+tint` on the shade cast onto that layer and `−tint` on the shade cast onto the layer below it (layer 1 needs only the first). Placing the same stamp again therefore changes nothing. An untinted cell leaves the board's shading alone. A stamp that would leave the board, or whose tint would take a stored shade past −255…255, is refused whole.
* **Keyboard.** Every tool has a keyboard path on the cell grid: arrows move the cursor cell (over a gap of stored cells that have no place on an iso-rotated picture it goes on to the next cell that has one), Space applies the current tool at it (for Select and Rectangle the first Space sets the first corner and the second sets the other; Ctrl held at the second Space fills a rectangle), Escape cancels a pending corner or clears the selection, and the move and copy of a selection can also be given as a number of columns and rows.
* **New board (T-20).** A board is created blank, or from an existing board as a template (its layout, size, layer count and titles, background (image, colour and music) and ambient light are copied; its tiles, vectors, programs, sprites, images and entry program are not). Width and height are 1 to 1000 tiles and the layers 1 to 64, and the stored grid with every layer must stay within the board format's cell limit ([size limits](spec/formats/board.md#size-limits)); the dialog shows the pixel size. The background image field is the one asked for: choosing a template fills it with the template's, and clearing it means no background. A new board never replaces an existing file. The last choices are remembered as preferences (`board.new.*`), and "Ask before creating a board" (`board.showNewBoardDialog`) off creates the next board from them without the dialog.

<a id="p0-board-objects"></a>
### Reawakened rules for the P0 board object tools (story 12.11)

Draw collision and trigger regions, place item sprites and pictures, and edit their stored fields without changing the rest of the board. These authoring choices complete T-23/T-26/T-34/T-35; they do not change the runtime or invent a new legacy storage encoding.

* **One active mode and edit.** Tiles, Vectors, Programs, Sprites and Images share the existing layer, viewport and command history. A completed drawing, point operation, move, rectangle or accepted inspector form is one undoable edit. Escape, a mode/tool/layer change or a cancelled picker discards unfinished geometry without changing the document. P1 shading and lighting are not presented as working modes.
* **Coordinates and snapping.** Point tables and pixel fields store integer board pixels; layer fields store the file's 1-based layer. Without the pixel-coordinate flag, geometry and image origins snap to the nearest vertex of the board's square or isometric grid, while sprite positions use the tile's stored bottom-centre base point from [board.md](spec/formats/board.md#coordinates). Pixel-coordinate mode rounds to integer pixels instead. A move anchors the first selected region point, otherwise its first stored point, the image origin or the sprite bottom-centre. Snap that anchor's destination and apply one uniform delta to the moved geometry, without re-snapping each vertex; square-grid midpoint ties round toward increasing coordinates. Ctrl reverses the snapping default. Shift constrains the next segment to an axis or diagonal of the current grid. The near-point/segment tolerance is 16 screen pixels, adjusted for zoom. Isometric rectangles follow the isometric grid, not a screen-aligned box.
* **Editing a stored region.** In Draw, dragging a nearby point moves it. Alt+click deletes a nearby point, or inserts a snapped point on a nearby segment; an ordinary segment click starts a new path instead. Alt+click away from that selected region resumes its path and adds the clicked point. Hidden geometry is not a canvas editing target. Enter closes a pending path and Ctrl+Enter finishes it open, matching right-click and Ctrl+right-click.
* **Stored slots and unedited fields.** Inspectors name the 0-based stored slot; it is not a promise of the compacted runtime item number (R-06). Empty program and sprite slots, numeric flag encodings, deprecated loaded vector types, image draw modes, reserved fields and opaque bytes survive unrelated edits. The editor does not offer deprecated vector type 4 as a new type.
* **Removal and order are explicit.** Clearing a file reference keeps its slot. Removing an object is a distinct **Remove slot and renumber** action: a native confirmation explains that later stored indices change, and cancellation changes nothing. Removal preserves the relative order and complete data of surviving records. Moving a vector to another slot is likewise an explicit operation, never sorting or compacting as cleanup.
* **Inspector drafts.** Numeric/text alternatives reach the same stored outcomes as canvas edits. A refused command leaves its draft available and reports the refusal. Applying a draft after its stored source changed refuses rather than overwriting an intervening canvas edit or a different renumbered record. Inline RPGCode preserves line breaks. Newly changed layer and stairs-target fields must name an existing 1-based board layer; unrelated unusual loaded values remain untouched. Navigation, selection and display visibility are view state, not document edits; linked definitions use the existing visit/return mechanism.

<a id="p0-connected-authoring"></a>
### Reawakened rules for connected authoring (story 12.12)

Follow a placed item's graphics and local programs to their source editors, then return to the board and run the saved result. These rules join the delivered P0 editors; they do not add the deferred item-behaviour forms.

* **Local and shared work are distinct.** A placement's activation and parallel-program references belong to that board record. Opening its item definition opens the one shared document identity; changing that definition or its artwork affects every reference to it. Describe other uses as unknown unless they are actually known, rather than implying the current placement owns the definition.
* **Links keep their owning game.** Resolve a linked source and its preview assets through the reserved folders of the source document's game, preserving the filesystem's stored spelling. Do not fall back to another game's identically named asset. Choose uses the existing confirmed picker; Open uses the existing source visit. Unsupported source-editor formats remain preview-only, not advertised as editable.
* **Return and Save are explicit.** A visit returns to the original board and stored-slot selection without changing placement data. Accepted edits remain in their shared document history. After a source is successfully saved, returning to its caller refreshes its saved-asset preview; previewing or returning does not save another document automatically.
* **A preview is not a run.** A board test starts the selected saved board with the saved setup and bypasses normal startup. A normal game run follows the saved main file's startup. Both use the existing immutable saved-project snapshot: later editor changes neither restart nor change an already running game. Save and start a new run to use the newer revision.

<a id="p1-board-clipboard"></a>
### Reawakened rules for the board clipboard (story 13.13)

These rules settle what T-28 leaves open: which selections can be copied, what is on the clipboard, what paste does and what is refused. Undo and redo of the board are the existing P0 ones; the clipboard adds no cross-document undo and no multi-document atomicity.

* **Host clipboard.** Copy, cut and paste exchange **text** with the host's system clipboard through the platform-services `clipboard` service (AD-20: `readText`, `writeText`; present only with the `clipboard` capability). A host without it says so and changes nothing; the editor never keeps a private clipboard of its own and never pretends a host can. A refused read or write (the page lacks focus, the user denied permission) is reported and changes nothing.
* **What can be copied.** Exactly two kinds of selection: a **region of cells** (the Select tool's rectangle or Select all, in Tiles mode) and **whole** vectors, programs, sprites or images of one family (in that family's mode). Everything else is refused with a message and **no change to the board, the history or the clipboard**: a **partial set of a region's points** (some but not all of the selected object's points are selected; all of them or none of them is the whole object), **lights** (while the user is working on lights, copy, cut and paste are refused; a light is edited in the Lights list or converted to shading and the shaded cells copied), and an empty selection.
* **Region contents.** A region copies each cell's tile on the selected layer (`""` is the empty cell; an isometric stored cell with no place on the picture is recorded as absent) and, when the board has exactly one shading layer, each cell's shade ([board.md](spec/formats/board.md#tile-shading)). A shade channel is copied and pasted **as stored**, a whole number in the record's `i16` range (−32768…32767): painting and Convert bound a typed shade to ±255, but baking a light into the shading can take a stored channel past that, and such a board must still round-trip. A board with more than one shading layer copies the tiles only and says so, because only one shading layer is meaningful to the editor. A board with no shading layer copies no shade, and pasting such a clip leaves the target's shading alone.
* **Object contents.** Whole objects are copied as stored: every field the format stores, including fields the editor does not show (version and residue are preserved, AD-18). Slot order is kept.
* **Clipboard text.** One JSON document: `{ "format": "tkr-board-clipboard", "version": 1, "kind": "region" | "objects", … }`. Text that is not JSON, has another `format`, another `version`, another `kind` or records that are not valid stored objects is refused with a reason and nothing is pasted; a newer version is never guessed at.
* **Paste.** A region is placed with its top-left cell on the keyboard cursor cell (an exception follows), on the current layer, replacing that layer's tiles (including with empty cells) and the shading of the covered cells. It is refused whole when any copied cell would land off the board or when a shade would have to go on a board with more than one shading layer. A shade of 0 on a board with no shading layer changes nothing: it neither creates a layer nor records an edit. A cell that already stores the pasted tile reference is left alone even when the board's lookup table names that reference more than once — its own stored slot is kept, so a paste of what is already there is not an edit. A region names **every covered cell** (and shade) it carries, not only those the editor's own copy of the board thinks differ, so the stored board decides what changed and a view working from a stale copy overwrites a cell another view changed instead of leaving it. Whole objects are appended to the end of their family, keeping their stored position, layer and every other field; they are refused whole when a copied object's layer does not exist on the board, and the paste requires the family exactly as the editor read it, so a view holding a stale copy cannot overwrite an object another view added or removed meanwhile (that paste is refused and nothing is applied). A region pastes only in Tiles mode and objects only in their own family's mode; a mismatch is refused with the mode to switch to. The clipboard also remembers the cell a region was copied from: a clip that does **not fit at the cursor** — a rotated-isometric selection whose bounding box starts on a stored cell with no place on the picture, or the whole stored grid, whose corner the pointer can never reach — pastes back at that stored origin instead, and says so, naming the destination when nothing changed there too; when it fits nowhere, nothing is pasted. A clip whose text carries no recorded origin (a hand-made or older one) is pasted only at the cursor and never at an invented origin; an origin that is not a pair of whole cell numbers is refused. A region **with gaps** (a rotated-isometric bounding box, where some cells have no place on the picture) writes only the cells it has and **selects nothing**, whether or not the stored board needed changing: a rectangle over it would let a later cut remove cells that were never pasted, and a previous selection could be such cells. After an **accepted** paste the pasted cells, or the pasted objects, are selected, and they are also selected when the **stored board** reports that it already showed exactly that (a genuine no-op, so a second copy takes the destination); a paste the file refuses selects nothing, and the no-op is decided by the document, not by the stale view. A pasted object starts with none of its points selected. A paste re-checks, after the clipboard read returns, that no other edit is being applied and that the user has not turned to the lights, and then applies nothing.
* **Cut.** Cut is copy, then removal in one edit of exactly the selection it copied. A region cut makes the copied tiles empty and the copied shades 0. An object cut removes the objects and **renumbers every later stored slot**, so it asks first, and a "no" changes neither the board nor the clipboard. The selection is frozen before the question: what is asked about, what the clipboard receives and what is removed are the same cells or slots. If the clipboard cannot be written, nothing is cut; and if the board changed under the selection while the question was open or while the clipboard was being written (the copied cells' tiles or shade no longer match, or the copied slots hold other records), nothing is cut and nothing is removed. That requirement travels **with the command** and is checked by the document against its own stored board before it applies (a compare-and-set), so an editor view that holds a stale copy of the board — a second split VS Code view whose snapshot has not caught up — cannot remove something it did not copy.
* **One command is one edit.** A region paste or cut is one `set-tiles` command (gesture `paste` or `cut`) carrying its tiles and its shade cells together; an object paste or cut is one `set-board-fields` command. One Undo takes it back and Redo puts it back, and a saved board reloads to the same tiles, shades and objects.
* **Select all.** In Tiles mode it selects every cell of the stored grid. In an object mode it selects every object of that family that is visible on the current layer, and when none is visible it clears the selection and says so rather than leaving an earlier, now hidden, selection for a later copy or cut; "Select all points" selects every point of the selected region. Selection is view state, never an edit.
* **Keyboard.** Ctrl+C, Ctrl+X, Ctrl+V and Ctrl+A on the board, and the same four actions as labelled buttons and workbench commands. Only these four keys reach the board from a control that is not a text field (a checkbox, a radio, a colour or a `<select>`); Ctrl+Z and Ctrl+Y do not — they stay the control's and the host's, never the board's history; a field that takes typed text, and a `<textarea>` or contenteditable region, keep their own clipboard and select-all. Every other key keeps the strict rule, so a focused control never deletes cells or switches tools.

<a id="p1-clean-board-image-export"></a>
### Reawakened rules for clean board image export (story 13.14)

Choose **Export PNG…** in the board editor, or invoke it from the focused editor's command palette. The export is prepared from the document's current in-memory bytes after pending edits settle; preparing or downloading it does not save, replace or otherwise modify project files. The generated PNG follows the authored-image storage policy in [images.md](spec/formats/images.md#storage-policy): indexed colour for at most 256 distinct RGBA colours, otherwise truecolour with alpha.

* **Current view** renders only the requested viewport through the AD-29 compositor, retaining the full-board parallax coordinates and matching the displayed canvas's camera, zoom and `#1e1e1e` padding; **Whole board** exports the full board extent and all layers. Both omit editor guides, grid, selection, cursor and drag overlays, and can independently include or omit sprites, placed images, painted shading and lighting. Hiding placed images does not hide the background image.
* **Output limits.** Exports are capped at 16 million pixels. Current-view export preserves the canvas dimensions; whole-board export preserves the board’s full pixel dimensions.
* **Host output.** Browser hosts provide an explicit **Download PNG** action and report that the browser download was started, not that it was saved; VS Code hosts provide **Save PNG** through the native Save As picker and report success only after the file write completes. A host without image export says that PNG export is unavailable; it does not write into the project as a fallback. Cancel remains available during preparation and invalidates any late result.

---

## 4. Tile tools (T-36 … T-39)

**T-36 Tile editor (pixel art).** An enlarged 32×32 editing grid with a transparency checkerboard and optional grid. Tools: pencil, eyedropper, flood fill, eraser, line, ellipse (outline or filled), rectangle (outline or filled), replace colour. Palette bank, an RGB colour picker, a **16-colour DOS palette**, and a transparent-colour swatch. Previews of the tile at 1:1 and **as an isometric projection**. Wrap-scroll the pixels N/S/E/W. **Isometric mode** exports the open `.tst` tileset as a separate `.iso` file; see [Permanently convert a `.tst` tileset to `.iso`](#permanently-convert-a-tst-tileset-to-iso) for the contract link and compatibility scope.
* Edit operations: single undo, clear, rotate 90/180/270, flip, mirror, **cut corner** (blank half the tile along a diagonal), **skew** (45°, wrapping or broken).
* Image operations: import an image (ICO, BMP, WMF and other images), **layer tile** (overlay another tile, optionally translucent at N %), shade tile (uniform RGB offset), greyscale.
* Effects: blur, motion blur, **light source** (pick blocker pixels plus an angle and length to cast hard shadows), texturise (random lightness dither), translucentise (pixel-pattern pseudo-transparency).
* Save: to a new or existing tileset (append), or **into a specific slot** (overwrite).

<a id="tile-artwork-drawing"></a>
### Drawing on a legacy tile in Reawakened

Saving an edit to a project tileset changes the tile on every board that uses that slot. The artwork view says so before you edit and does not claim to know every use. A browser session copy does not change the original tileset. Choosing a brush does not change the source.

Use the tools on the enlarged checkerboard, or enter a pixel column and row. Coordinates start at zero. Arrows move the pixel cursor; Space or Enter uses the selected tool there. For a line, rectangle or ellipse, drag between endpoints, or use the tool twice to set the two endpoints. The preview follows the cursor and Escape cancels it. One completed gesture gives one Undo; changing the tool, color, tile or grid does not edit the file.

Fill follows matching pixels through shared edges. Replace starts at the chosen pixel and changes every matching pixel in this tile, even in disconnected areas. Transparent pixels match each other. The eyedropper picks a color, including transparency, without painting. Rectangles include both endpoints; lines and ellipses use the [drawing raster rules](spec/engine/display-input-audio.md#reawakened-light-and-raster-arithmetic). The eraser, a transparent brush swatch and Clear all write transparent pixels.

The DOS swatches use the first sixteen [DOS palette](spec/formats/tiles.md#dos-palette) entries. The brush palette bank holds eight colors, including transparency, for recall while the view is open. Picking or storing a color does not change the file's palette encoding or reduce its colors. If the tile's format cannot store the selected color, the edit is refused rather than approximated.

The 1:1 and isometric previews do not alter the tile. A 16-pixel tile displays at its stored size in the 1:1 preview; the isometric preview doubles it before projecting it, as the runner does. The isometric preview uses the [same 2D-on-iso projection](spec/formats/tiles.md#reawakened-iso2d-projection) as the runner.

<a id="permanent-iso-conversion"></a>
### Permanently convert a `.tst` tileset to `.iso`

Choose **Export Tileset as .iso** to save the open `.tst` tileset to a separate `.iso` file. This does not edit the source.

The export preserves tile count and order in the existing version-30, detail-150 format and leaves the runner/preview projection unchanged. Its conversion rules, including transparent `x=32` and refusal cases, are defined by [the permanent 2D-to-ISO conversion contract](spec/formats/tiles.md#reawakened-permanent-iso-conversion) and implemented by [PR #3876](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/3876).

### Preview tile effects before applying

Choose an effect and adjust its settings to see what it would do. Preview and Cancel do not edit the tile; Apply gives one Undo. Save while a preview is open writes the last accepted pixels. If another view edits that tile or changes the document revision, open a fresh preview rather than applying old pixels.

The effects use the original pixels throughout, so processing order never changes the picture. Coordinates start at the top left, with x going right and y going down. Color channels use integers from 0 to 255. Round a positive half to the next integer, and clamp adjustments to the byte range.

| Effect | What it does |
| --- | --- |
| Layer another tile | Place a same-size tile over this tile with an opacity from 0 to 100%, using the [source-over rules](spec/formats/native-artwork-source.md#pixel-coordinates-alpha-bounds-and-payload). Convert the percentage to the nearest byte. Zero opacity leaves the original unchanged. |
| Shade | Add each signed red, green and blue adjustment (−255 to +255) without changing coverage. |
| Grayscale | Set red, green and blue to the same rounded value: `(299r + 587g + 114b) / 1000`. |
| Blur | Average each painted pixel with the samples in a square radius of 1–8 pixels. Ignore samples outside the tile and weight the remaining colors by their alpha. Keep the original pixel's alpha, so blur does not fill holes or grow the outline. |
| Motion blur | Average painted pixels along a line of length 1–32 pixels in the chosen direction, including the pixel itself. Angle 0 points right, 90 points down. Round the endpoint to the nearest pixel, then follow the [line raster rules](spec/engine/display-input-audio.md#reawakened-light-and-raster-arithmetic). Keep the original alpha and ignore samples outside the tile. |
| Cast shadow | Extend a line 1–32 pixels from each chosen blocker at the chosen angle. Drop points outside the tile, never darken a blocker, and darken other painted pixels on those lines once by the chosen 0–100%. A shadow does not paint transparent areas. |
| Texture dither | For each pixel, advance a seeded 32-bit sequence, starting at the chosen seed (0–4,294,967,295), in row order. The next value is `(1,664,525 × previous + 1,013,904,223) modulo 2³²`. Add `value modulo (2 × amount + 1) − amount` to each RGB channel of a painted pixel. Amount 0 leaves the original unchanged. |
| Patterned transparency | Keep the original pixel if `threshold × 100 < coverage × 16`; otherwise erase it. Repeat this four-by-four threshold pattern from the upper-left: `0 8 2 10 / 12 4 14 6 / 3 11 1 9 / 15 7 13 5`. Coverage is 0–100%. |

For a legacy tileset, Apply refuses colors or partial alpha the file cannot store; it never silently reduces the palette or converts alpha. Use patterned transparency for an explicitly dithered result. Editing a native artwork source preserves the original as an editable hidden layer and puts the result in the edited layer for the chosen frame. Other frames and layers are not flattened. Effects save pixels and layer opacity, not a second set of live filter settings.

### Import an image into one legacy tile

Choose an image, move the crop to the pixels you want, and review it before replacing the selected tile. The crop is exactly the tile's stored size (16×16 or 32×32), with its top-left x and y measured from the image's top left. It starts at (0, 0). The editor does not scale or pad a partial crop. For extracting several tiles at once, use the Tile Grabber.

The shared still-image decoder imports PNG, Windows BMP, the first GIF frame, and supported [sequential JPEGs](spec/formats/README.md#images). The image's bytes determine its format, not its filename. A file the editor cannot read, including an unsupported ICO or WMF file, is named in the refusal. The original image is never written.

The preview shows the image's alpha. Choose **Replace tile** to keep the current slot number, or **Append tile** to put the crop after the last existing slot. Appending into an empty `.tst` creates tile 1 at that file's stored size. The editor shows the exact slot before you apply, never renumbers existing tiles, and refuses a set that already contains 32,767 tiles.

For **Replace tile** and **Append tile**, Apply stages one undoable edit; Save writes it through the normal tileset editor. A crop with partial alpha, a color that the tile's palette cannot store, or opaque RGB (0, 1, 2) in a true-color tileset is refused rather than converted. Cancel and stale destination revisions do not write any tile pixels. To save the crop without changing the opened tileset, choose [**Another tileset**](#save-a-tile-into-another-legacy-tileset).

### Save a tile into another legacy tileset

Use **Save Tile to Tileset** to copy the selected tile's accepted pixels, or choose **Another tileset** in image import to save the reviewed crop. Enter a `.tst` filename in the current game's `Tiles` folder and choose **Review destination**. Use the next slot to append or enter an existing slot to overwrite it. A new file starts at tile 1 in true color at the source tile's stored size. An existing file keeps its size, palette and all slots other than the one you replace. The editor does not scale pixels, convert alpha, or write to an open destination.

Cancel leaves both files unchanged. Save checks the source and destination again; if either changed since review, review the current files rather than overwriting the newer work. It keeps a recovery checkpoint before replacing the destination. Like a normal project save, this coordinates with other editor views but cannot lock files against other applications. The source file and source history are unchanged. Use the destination's recovery history to restore an overwritten slot.

**T-37 Tile grabber (image → tiles).** Load an image and review a grid with independent cell width/height, origin, margins, and gaps; inferred layouts are proposals only. Click/drag or use accessible selection. Right-click reanchors the grid. Use the same rectangular pitch in standard and isometric modes; ISO extraction keeps only the `.iso` diamond mask. An optional vertical half-cell offset is available for ISO; alternating-row source staggering is not inferred. Choose standard 32×32, ISO 64×32, or legacy 16×16 output (doubled by the runner). A mismatched source cell requires explicit nearest-neighbor fit opt-in; per axis, output coordinate `d` samples `floor(d × sourceSize / outputSize)`. Partial cells pad transparently by default; authors may skip partial or blank cells. Choose alpha or exact RGB-key transparency. Refuse partial alpha or opaque RGB values that cannot be represented by the selected legacy output; never silently threshold.

**T-38 Tileset editor.**
* Single-tile conversion: add `.gph` files to a set by wildcard; view a set tile by tile; export a tile to `.gph`; remove duplicates.
* **Advanced mode:** two tilesets side by side (`.tst ↔ .tst`, `.tst → .iso`, `.iso ↔ .iso`). Insert a tile from the other set, delete, insert blank, move up/down, drag to reorder, set the display width. Edits are made on copies until OK.
* A warning that reordering breaks existing references.

**T-39 Animated tile editor.** Build a `.tan` from a sequence of tiles and set its frames per second. Preview playback.

---

## 5. Script tools (T-40 … T-46)

**T-40 Program editor.** A text editor for `.prg` with **live syntax colouring** (configurable colours and styles per token class). A **bookmark bar** lists comments, functions and labels for quick navigation. **Call tips** show the signature of the function being typed. **Quick reference** lists every built-in with its syntax and description, and inserts on double-click. A configurable header template for new programs. "Notepad mode" (distraction-free window).

**T-41 Test run with fixtures.** Run the current program in the engine. **Test preferences** supply a font, font size, message-window graphic, a set of party members and a board, so the program can run without the rest of the game. *Reawakened:* the test preferences are a saved program-test setup in `.tkr/launch.json` (ADR 0022 D8.7).

**T-42 Indent wizard.** Re-indent code by brace depth (indent width configurable). *Reawakened:* the formatter of TOOL-4, offered as a reviewed workflow ([TOOL-11](spec/engine/rpgcode-tooling.md#tool-11)).

**T-43 RPGCode Update Wizard.** Converts pre-3.1 programs project-wide, file by file with per-file opt-out: quote unquoted string arguments and map keys; change `=` to `==` in comparisons; strip `!`/`$` sigils; modernise comment styles. *Reawakened:* offered as the reviewed `update` workflow of [TOOL-11](spec/engine/rpgcode-tooling.md#tool-11), over the conversion contract of [rpgcode-dialects.md](spec/engine/rpgcode-dialects.md#tk2-conversion-contract); a Toolkit 2.x original is never overwritten, its 3.1 result is written as a copy.

**T-44 Cleanup wizards.** *Auto-command wizard*: remove legacy `#` prefixes and wrap loose dialogue lines in message-window calls. *Cleanup wizard*: run all cleanups on every program in the project. Both claim to preserve behaviour. *Reawakened:* the reviewed `cleanup` workflow of [TOOL-11](spec/engine/rpgcode-tooling.md#tool-11); a stage that is not proved to preserve behaviour is skipped and named.

**T-45 Visual event builder.** An alternative, form-based way to write a program. Pick commands from categories (Text, Display, Player, Fight, Control, Items, Variable manipulation, Input, Info; about 160 command templates). Fill typed parameters (file pickers that know the right folder, numbers, strings). Insert or delete lines. **Build to RPGCode**. A small visual screen-layout canvas comes with it. This was a lesser-used tool. Include it if the rebuild targets beginners.

*Reawakened:* The [visual event and placement contract](spec/engine/rpgcode-tooling.md#tool-12-visual-events) uses one RPGCode source, preserves unsupported code, and admits templates one at a time. The legacy template count is not an approved inventory.

**T-46 Capitalisation / formatting helpers.** Normalise built-in names to canonical case. *Reawakened:* the `canonical-case` workflow of [TOOL-11](spec/engine/rpgcode-tooling.md#tool-11), which changes spelling and never indentation.

---

## 6. Character, item and enemy editors (T-50 … T-58)

**T-50 Character editor — Stats.** Name. Starting experience, HP and max HP, DP, FP, SMP and max SMP, level.
* **Advanced:** rename the script variables bound to each stat (defaults are derived from the character's name).
* **Profile picture:** image, tile or tile bitmap, shown at 64×64 in the menu and battle.

**T-51 Character — Special moves.** Category name (e.g. "Spells"). A list of up to 200 moves. Each has an unlock rule: minimum experience, minimum level, or `variable == value`.

**T-52 Sprite graphics editor (shared by characters and items).**
* A stance list: 8 directional walk animations, 8 idle animations, battle stances (Attack, Defend, Special Move, Die, Rest; characters only), and **custom stances** (create, name, delete).
* Pick an `.anm` or animated GIF per stance. An animated preview.
* An **assignment wizard**: from a file-name template such as `hero_*.anm`, fill all directions automatically.
* A **vector base editor**: preview the stance with an origin crosshair at the bottom-centre. Edit the **collision** and **activation** polygons with draw and move-point tools and an editable point table. Default shapes are a small or large rectangle, or a diamond for iso. Import bases from another sprite. Only one pair per sprite.
* **Speed** (seconds per step) and **idle delay** (seconds).

**T-53 Character — Equipment.** Which body slots exist for this character, and names for up to 10 accessory slots.

**T-54 Character — Levels.** Experience for the first level-up. Growth per level (% for exponential or points for linear). Max level. HP, DP, FP and SMP growth per level. Level-up program.

**T-55 Item editor.** Name/handle and description. **Equipable** (slots, accessory name, stat bonuses while equipped, equip and remove programs, battle animation). **Menu-usable** (+HP, +SMP, program). **Board-usable** (multitask program while on the board, activation program when picked up or talked to). **Battle-usable** (+HP, +SMP, program). Buy and sell prices. Key item. Usable by all characters or a list of up to 50. Graphics via T-52.

**T-56 Enemy editor.** Name. HP, SMP, FP, DP. Can-run flag with a run-away program. Critical chance on and by the enemy. **Graphics** (Rest, Attack, Defend, Special, Die, plus custom stances). **Special moves** with weaknesses and strengths. **Tactics**: AI level (low, medium, high, very high) or a custom AI program. **Rewards**: experience, gold, defeat program. "Add enemy to game" jumps to the main file's encounter pool.

**T-57 Special move editor.** Name. Damage (FP). Target SMP drain. User SMP cost. Program. Status effect. Animation. Battle-usable and/or menu-usable. Description.

**T-58 Status effect editor.** Name. Duration in rounds. Speed up, slow down, disable. HP and SMP change per round (negative heals). Program per round.

<a id="special-move-status-effect-editors"></a>
### Reawakened rules for the special move and status effect editors (story 13.10)

Open a `.spc` or `.ste` in the browser or VS Code and edit every field of T-57 and T-58 in one form. The stored-value rules (usable flags, on/off flags, signed amounts, kept references and untouched bytes) are in [battle data: editing special moves and status effects](spec/formats/battle-data.md#battle-data-editor-rules); this section says what the form does.

* **One form per format.** A special move shows its name, damage (FP), user SMP cost, target SMP drain, program, status effect, animation and description, and two checkboxes, "Usable in battle" and "Usable from the menu". A status effect shows its name, rounds, speed up, slow down, disable, HP and SMP per round with an on/off box each, and the program with its on/off box. Each box says what is stored: ticked means the usable-ness the format ruled, not the raw byte.
* **Linked, not merged.** A special move's status effect, animation and program, and a status effect's program, are references with Choose and Open, through the same confirmed picker and source visit as the other editors. The linked status effect's own numbers are shown beside the move, read from its saved file; changing them opens the status effect's own editor and its own document history. A missing file is reported beside its reference and the reference is kept.
* **Signed fields say so.** A negative damage, HP amount or SMP amount is shown as healing or restoring. The form states no rule about rounds below 1, a disable that nothing removes, or the stat clamp beyond a link to the battle rules.
* **Text being typed.** ([ADR 0022 D16](adr/0022-shared-editor-authoring-contracts.md#d16--typing-in-a-form-field-is-an-edit-3385).) What you type is part of the document from the first character, like typing in a text file. The tab shows unsaved at once, so the host's own Save, Save All, close question, Revert and autosave all include it. Everything typed in one field, from clicking into it until you leave it, is one Undo step; typing after an Undo replaces what Redo would have brought back. Text the file cannot store yet (`-`, `1.5`, a number out of range, a character the code page cannot hold) is kept with its reason beside the field: the document stays unsaved, every save refuses it and writes nothing, and **Discard the unapplied text** removes it as an edit of its own, so Undo can bring it back. With autosave on, a pause of the autosave delay saves the value typed so far; text the file cannot store is never autosaved. Every view of the document shows the same text, and **Save my version** after a conflict refuses while a field holds such text, keeping the conflict and both versions. A hot-exit backup holds the latest keystroke and any such text. Description line breaks keep the separator the file used for each line, judged keystroke by keystroke: deleting a line and typing it back gives it its neighbour's separator.
* **Second view and Undo.** When you return to a move, both views read the current saved status effect. **Use the version on disk** discards text a field holds in every view.
* **Honest limits.** A Toolkit 2 text special move or status effect opens read-only with the reason. The form creates no enemy and starts no fight; use the saved files in a battle through an enemy that lists the move (enemy authoring is story 29.8).
<a id="fight-background-editor"></a>
### Reawakened fight-background editor (story 13.11)

Open a `.bkg` in the browser or VS Code to edit its picture, battle music and four separately labelled menu/action sounds. The six references use the shared project picker and link checks; missing references stay visible and are not cleared. Binary minor-2 and minor-3 files preserve their original version and trailing bytes. Toolkit 2 text backgrounds remain read-only and are never converted. The browser auditions WAV and MIDI references through its audio service, deciding the format from the file's first bytes rather than its name, and the picker also lists a valid WAV or MIDI stored under another name; VS Code currently reports that audition is unavailable, while leaving each reference editable. Open appears only for a link the host can open: the browser opens a registered editor's file such as a `.tbm` and shows no Open for a plain picture or sound, while VS Code also hands `.bmp`, `.gif`, `.jpg`, `.jpeg`, `.png`, `.wav`, `.mid` and `.midi` links to its own open command, so what appears is VS Code's choice (its media preview does not register MIDI, so a `.mid` or `.midi` link gets VS Code's default handling for a file it has no viewer for). Audition is a separate action and does not establish what a running battle plays. See [fight-background editor rules](spec/formats/battle-data.md#battle-background-editor-rules).


---

## 7. Graphics composition editors (T-60 … T-65)

**T-60 Animation editor.** Frame strip navigation (previous, next, append, insert, delete) and playback. Per-frame image (picture, tile or tile bitmap), **per-frame transparent colour** picked from the frame, per-frame sound. Global frame delay (text field and slider). Size from presets, manual entry, or the image's own size.

<a id="native-clip-editor"></a>

### Native animation clips

Open a native `.tkranm` clip to inspect and edit its own canvas, timing and frame properties. A native clip is a separate document from a legacy `.anm`, with only the frames it actually lists and no legacy slot limit.

* **Keep the author's text.** Apply a property change, then save: the existing in-place clip edits preserve unrelated lines and comments. Undo and Redo use the host's document history; in VS Code the text editor and visual editor share the same native text buffer and undo stack.
* **Keep absence meaningful.** Missing optional sound or colour keys remain absent until explicitly added. A refused edit or unreadable file is reported rather than silently repaired.
* **Keep plugin data.** Clips with valid plugin blocks open normally. Property edits preserve those blocks, including comments and formatting, without interpreting their contents. The editing path does not add, remove or reorder frames or tags; native clip runtime loading and asset preview are separate work.

References: [native animation clip](spec/formats/native-animation-clip.md#reference-reader-writer-and-importer), [shared editor document rules](adr/0022-shared-editor-authoring-contracts.md).
<a id="native-editable-artwork-source"></a>
### Native editable artwork source

Open a registered `.tkrart` source document to inspect its canvas, layers, named regions and ordered frames. Edit layer, region and frame properties through the shared source document: comments and unrelated text, IDs, recipes, cel and patch payload paths, missing authored references and opaque plugin data stay with their original manifest. Undo, redo, save, conflict handling and host working-copy recovery remain under the ordinary document and host services. The project checker reports unresolved managed source/frame/region references and missing raster or content-addressed payload files; raster crops are checked against decoded image bounds.

Use the **Region map** to see the selected frame's artwork beneath its named crop outlines. A compact overview keeps the selected crop in the context of the whole canvas. Select a region from the map or its named list, then choose **Edit selected crop** to reach its existing numeric fields in the adjacent source inspector. The list keeps overlapping crops accessible by keyboard.

Choosing a frame or region, focusing a region, and returning to the whole canvas never edit the document or create an Undo entry. The map shows accepted coordinates, including Undo and Redo, not unapplied field text; changing the view keeps those drafts. If a selected record disappears, show a remaining valid selection or an empty frame rather than stale geometry. Pixel drawing and publishing new PNGs remain separate from this geometry workflow.

**Draw new region** lets you mark a named crop directly on the selected frame. Drag from one pixel to another; both endpoint pixels are included, and dragging in either direction works. A click makes a one-pixel region. The rectangle stays inside the canvas. **Create whole-canvas region** is the keyboard-accessible alternative: create the crop, then use **Edit selected crop** for exact coordinates. Each creation adds one source-local region and its rectangle in the selected frame only; it does not infer rectangles in other frames, copy pixels or publish a payload.

A new logical region gets a fresh `region-<UUID>` ID, checked against active and retired region IDs, and a normal editable display name. Do not allocate the lowest reusable numbered ID: a different creation after Undo must not inherit the removed region's references. Undo and Redo of the same creation retain its original ID. Existing records, comments, formatting, plugin data and payload references are preserved when the two new records are inserted.

Drag the selected region to move it, or a corner handle to resize it. Movement keeps its size; resize keeps the opposite corner fixed and stops at one pixel rather than flipping the crop. Bounds are whole pixels within the canvas. During a gesture, show a temporary outline without changing the source or saved pixels. Releasing the pointer submits one normal region command and creates at most one Undo entry; a no-op creates none. Escape, pointer cancellation, loss of pointer capture, closing the view or changing frame cancels the temporary gesture without editing. A changed or removed target is refused using its captured starting rectangle rather than overwriting a newer edit.

Region creation and manipulation are registered editor commands. Read-only, conflict and saving states disable them while leaving navigation available. Unapplied fields on other records survive; moving or resizing a region with its own unapplied crop fields is disabled until those fields are applied or discarded. Selection and inspector focus after creation follow the accepted document snapshot, not an optimistic invented record or an old acknowledgement. Geometry authoring remains available when a host cannot show dependency-backed pixels.

The read-only pixel preview uses the accepted source document, including unsaved edits and Undo/Redo, rather than rereading an older saved manifest. It composes ordered recipe inputs, visible layers and replacement patches using the [native artwork composition rules](spec/formats/native-artwork-source.md#pixel-coordinates-alpha-bounds-and-payload). An unapplied field draft does not alter the picture. Changing frame or source cancels the old request; an old result must never appear beneath a newer frame's outlines. **Refresh artwork preview** rereads dependencies without editing or saving anything.

Preview loading must stay inside the document's project and enforce the native dependency, decoded-size and work limits before allocation or composition. Managed PNGs are read into bounded temporary memory, verified against their digest filenames, then decoded without a browser canvas round-trip. Preview input files, including ordinary recipe rasters, are limited to 128 MiB each and 512 MiB in total across distinct image paths. The aggregate preview limit also covers ordinary rasters so large non-pixel image sections cannot accumulate without a bound. These preview limits do not change the native file format. No preview writes a manifest, payload, checkpoint or generated output.

Browser project folders can provide bounded reads. A host backed only by whole-file reads, including the current VS Code filesystem adapter, cannot safely enable dependency-backed pixel preview: show the specific unavailable reason and keep the geometry map and source editing usable. Missing, malformed, changed, over-limit or incorrectly hashed inputs also show a reason instead of invented pixels or a partial picture. Loading and failure clear the previous picture. A completely input-free frame can still be shown as transparent without reading files. This capability boundary does not defer metadata editing or authorize new native PNG publication.

**Grow canvas** adds room at the right and bottom without moving or resizing existing artwork or named crops. Set the new **Canvas width** and **Canvas height** in the source inspector, then apply them together as one Undo entry. Neither dimension may shrink; at least one must increase. Use whole pixels within the source's [dimension and aggregate frame limits](spec/formats/native-artwork-source.md#pixel-coordinates-alpha-bounds-and-payload). The canvas origin, every ID, region rectangle, cel/patch offset, recipe input and payload reference stay unchanged. Growing may reveal stored pixels previously clipped by the old canvas; otherwise the added area is transparent.

Unapplied canvas dimensions do not change the map or saved source and block Save alongside other unapplied fields. If the accepted canvas changes before Apply, retain the draft and refuse to overwrite that change; **Discard canvas changes** clears only this canvas draft. An older acknowledgement must not erase dimensions typed after submission. Read-only, conflict and saving states disable growth. Growth changes only the existing manifest's two canvas values through its normal text authority; it creates no PNG, generated asset, new region or placement. Undo/Redo and save/reopen restore the accepted dimensions and leave all unowned manifest text and existing payload bytes intact.

This persistence slice is not a pixel-drawing or recipe editor. It does not infer generated-output freshness, write generated art, alter terrain behavior or enable Hash PNG+JSON interchange ([native artwork source](spec/formats/native-artwork-source.md); [ADR 0046](adr/0046-native-artwork-source-and-interchange.md)).

<a id="native-region-brushes"></a>
#### Native region brushes

**Implementation planned under #2322; not a claim that these controls are available yet.** Make a saved region into a reusable board brush without copying its artwork into each placement. Keep the artwork canvas central, with a selected-region picture and **Create native region brush…** / **Use on board** beside it, following the [Connected Editor artwork workspace](design/connected-editor/README.md#boards-and-artwork). Selecting a brush never paints a board.

Creation captures one saved source path, frame ID and region ID. It makes a **still-frame, 2D brush with 32 × 32 pixel cells**, using output detail `1` and alpha-mode native tiles without visual transforms. It does not turn the source's timeline into an animation. Show the cell dimensions and planned files before writing. If the crop is not a whole number of cells, extend the new brush canvas at its right/bottom with transparent pixels; do not resize or alter the selected pixels. Validate every cell through the scene lowerer's actual target encoder, including refusal of partial alpha and opaque RGB `(0, 1, 2)`, before creating anything.

**The saved native brush is an existing `.tkrtst`, not a new file type or a legacy bitmap.** A new recipe-only `.tkrart` samples the original `{source, frame, region}` at offset `[0, 0]` and defines fixed per-cell regions. Each new `.tkrtle` refers to one region. The `.tkrtst` lists those tiles and records explicit, append-only output slots. Allocate every geometric cell, including fully transparent cells: later crop edits can bring visible pixels into those cells. No original source record or PNG is changed, no managed PNG is published, and no second crop is added to the managed-sample shape.

A brush-compatible tileset has `expects: {projection: 2d, cellSize: [32, 32]}`, detail `1`, and still alpha-mode members without `kitbash` transforms. Every member samples the same saved artwork source and frame. That source's canvas dimensions are multiples of 32; each member's named rectangle is exactly 32 × 32, grid-aligned, in bounds and at a unique cell position. Resolve positions from those rectangles, **never palette order, output slots or filenames**. The source canvas defines the brush bounds. A genuinely absent palette cell is a no-op, unlike a transparent but allocated tile. Reject an incompatible or unresolved member with a located reason; do not silently substitute a legacy reference.

The created brush's derived canvas and cell rectangles stay fixed when the original named crop moves or its source grows. Rebuild consumes the moved crop's pixels; existing brush cells, native tile paths and slot numbers remain unchanged. Resizing the original crop uses the derived source's authored clipping/transparent-area rules, not automatic brush resizing. Changing the derived canvas is an explicit brush-layout edit. Reordering the tileset palette or changing its generated target does not change brush identity or cell positions. Native renames update the ordinary native references. Legacy `.tbm` brushes keep their existing layout, tint and generated-reference semantics.

Choose a saved native brush through a project-scoped **native brush chooser**, including after a workspace reload. Resolve its native graph and preview its members without requiring a generated `.tst`; never fall back to missing or stale generated pixels. **Open artwork** uses the existing `.tkrart` document route. This workflow does not require or claim an existing `.tkrtst` visual editor. Selecting a brush only changes the retained project brush selection, not either source document or a board.

Stamping is one accepted scene edit and one Undo. Resolve in the destination game's current inventory, require each tile's unique forward owner, matching member and scene projections, and a complete output binding accepted by the forward allocation validator. Store `{tile: <.tkrtle path>}` in manual overrides. Keep other terrain, placements and **all shading unchanged**: this native brush has no per-cell tint. Leaving the board or breaking retained final-run data such as `legacy.excessTiles` refuses the entire stamp. Update only owned override values, allowing a new cell beside a commented existing override without rewriting that comment. Capture the originating view, floor, anchor, brush selection and authoritative accepted revision, together with the resolved tileset, member, artwork and ownership-inventory revisions/fingerprints. Revalidate them at the receiving edit boundary, including newly added or changed owners. Floor/brush switches, graph changes, intervening edits and edit-then-Undo cannot authorize a delayed old stamp. Undoing placement never deletes brush files, rewrites artwork or recycles slots.

Only saved, unchanged inputs can be used for creation. Unapplied fields, dirty dependencies, saving/conflict states, cancellation, project changes or changed source fingerprints refuse publication; retain the creator's selection and drafts. Preflight the **proposed derived source as the closure root**, charging its YAML, records, canvas and composition work together with all original dependencies against the existing aggregate limits. Reuse bounded preparation and composition, with one prepared closure at a time and no whole-file fallback. A host without the necessary bounded reader reports that limitation and creates nothing; its existing geometry and source-record editing remain usable.

Use existing project-bound destination and checkpoint services with **creation-only** semantics. Refuse observed files (even empty or byte-identical ones), case aliases, links and incompatible ancestors. Also refuse a generated target already declared by another native producer or covered by another producer's ownership receipt, even when no generated file exists. Serialize same-editor destination/target claims, and recheck at the final write boundary. Use exclusive creation where available; otherwise visibly disclose the existing **single-user, non-atomic creation** limitation: an external writer can create a destination after the check and have it replaced. This does not relax immutable managed-PNG publication.

Record one checkpoint group, write dependencies before the referring tileset and stop at the first failure or interruption. Keep source/project/cancellation guards alive through the checkpoint queue and publication, not just initial preparation. Creation recovery retries must refuse an observed replacement rather than ask permission to overwrite it. Report confirmed-created, failed, uncertain and unattempted paths separately; matching bytes are not a successful write receipt. A write whose receipt failed stays uncertain and is not automatically deleted. Opening or selecting the brush after successful creation is a separate outcome.

Creation, brush selection, placement and navigation are registered commands in shared `editor-ui`; hosts provide I/O and document authority, not another editing model. Prove create/reopen, two native scenes and exact runner pixels; then move the original crop, grow its source, reorder the palette and change the generated target while preserving native identities and cell positions. Native pixel editing remains unfinished under #2322; only new managed-PNG publication and its durable reopen proof stay deferred to Epic 15/#3858.

**T-61 Animation wizard.** (a) From image files: multi-select, alphabetical order, insert at a position. (b) From tiles: set the frame count, then compose each frame on a 4×4 tile grid from the tileset browser. Multi-tile frames generate `.tbm` files from a name template. After the wizard, the animation size is set from frame 1 and the transparency from frame 1's top-left pixel.

<a id="t-62-tile-bitmap-editor"></a>
**T-62 Tile bitmap editor.** Set width and height in tiles. Draw and erase tiles from the tileset. **Per-tile shading** (RGB −255…+255 with hue picker and lightness slider). Grid and redraw.

In Reawakened, a [tile bitmap](spec/formats/tiles.md#tile-bitmap-tbm) (`.tbm`) opens in its own editor in every host. It shows the grid of cells, a preview of the composed picture, and one selected cell.

* **Size.** Width and height are whole numbers from 1 to 40 tiles (the editor's limit, not the file's). Growing adds empty cells on the right and bottom; shrinking removes cells from there. Cells that stay inside the new size keep their tile and shade. The extra row and column the file stores beyond the drawn grid, any trailing bytes and the version stamp are written back as they were read.
* **Draw and erase.** Three tools, **Select** (the default: a click only selects the cell, so its shade can be set without changing its tile), **Draw** and **Erase**. With Draw, clicking a cell, or pressing Enter or Space on it, puts the tile chosen in the shared browser ([T-24](#t-24-selected-brush)) on that cell, as the browser names it (a tileset tile, a single tile or an animated tile); with Erase the same action empties the cell. Each cell change is one undoable edit and neither Draw nor Erase changes the cell's shade, so a shaded cell can be re-drawn without losing it. Choosing a source in the browser changes no bitmap by itself. A whole stamp brush is not a tile, so Draw explains that it needs a single tile instead of changing the cell.
* **Per-cell shading.** The selected cell has three number fields, Red, Green and Blue, each −255 to +255; the saved file holds exactly those numbers. Two shortcuts set them. The **hue picker** is a colour chooser: mid-grey (128, 128, 128) means no shade, a lighter channel adds to that channel and a darker one subtracts, so a chosen channel value *c* gives the shade 2 × (*c* − 128), limited to −255…+255. The **lightness slider** (−255…+255) shows the average of the three numbers and moves all three together by the change, each limited to −255…+255. These shortcuts are editor controls only; the file stores nothing about them.
* **Grid and redraw.** The grid switch draws 32-pixel lines over the preview; it is a view setting and is never saved. **Redraw** composes the preview again from the document as it is now. The preview is the picture the engine composes from the cells, [one `width · 32 × height · 32` picture with each cell's shade applied](spec/formats/tiles.md#tile-bitmap-tbm), not a second renderer.
* **Lifecycle.** Edits use the project's ordinary undo, redo, save, conflict and revert workflow. A file the editor's writer cannot reproduce byte for byte opens read-only with the reason. A tile reference the project does not hold stays in the file and is drawn empty in the preview, with a warning.
* **Keyboard.** The cell grid is one tab stop and moves with the arrow keys; Enter or Space applies the current tool, Delete or Backspace erases, and every other control is a native field or button.

**T-63 Background (battle) editor.** Image (picture or tile bitmap), battle music, four menu sounds (move, choose, ready, can't-do).

**T-64 Skin editor.** Legacy UI skin: window graphic and button graphic.

*Reawakened:* The [native skin document and editor-only preview](spec/formats/main-file.md#editor-skin-authoring) do not change the stored legacy fields or the game's appearance.

Open a `.tkrskin` ([native skin contract](spec/formats/native-skin.md)) in the browser or VS Code. In plain words: the page names the picture used for a window and the picture used for a button, shows each actual picture beside its role, and says **Preview only: the engine does not use skins yet.** Each role has its own **Choose … image…** button that opens the project's image picker; choosing an image changes only that role's reference, and cancelling the picker or either question it asks changes nothing. Each change is one edit with the project's ordinary undo, redo and save. The preview draws the picture's own pixels at their own size, found whatever the case of the file's name, and says when a picture is missing or cannot be read. Saving rewrites only the chosen reference text, so the version, comments, tags, metadata and plugin blocks are kept, and a save that fails leaves the edits on screen and unsaved. The editor never writes the `.gam` file or its two legacy skin fields.

<a id="t-65-bitmap-font-editor"></a>
**T-65 Bitmap font editor.** Restore the glyph editor shown in the [older Toolkit manual](../_bmad-output/initiative-rpgtoolkit-reawakened/research-what-survived-of-rpg-toolkit/legacy-ui-visual-archaeology.md#fig-097---font-editor-files-image097png-372x230--image098jpg-372x230). In Reawakened, create or open a [Toolkit 2 bitmap font](spec/formats/legacy/text-formats.md#font-toolkit-2-text), browse its 256 character slots, and draw or erase ink in the selected 8 × 8 glyph with a pointer or keyboard. Preview sample text at a chosen size with bold, italics and underline. The preview settings belong to the view and leave the glyphs unchanged. Glyph edits use the project's ordinary undo, redo and save workflow. Save and reopen the same `.fnt` format, preserving every unedited glyph.

The preview uses the same crisp bitmap rendering as the player. Scale the glyph's ink to the selected size, including sizes above 8 px, with hard pixel edges. Bold extends ink to the right, italics slant the rows, and underline draws a separate line. The style switches affect how the preview draws. The saved file contains the edited 8 × 8 cells without style overrides.

In Reawakened a `.fnt` opens in its own editor in every host. It shows the character strip, the glyph grid, the sample-text preview and Save.

* **Create or open.** Open a `.fnt` from the project like any other file. **New Font…** (the navigator's **New** menu in the browser host, **RPG Toolkit: New font** in VS Code) asks for a path in the game's `Font` folder, starting from `Font/new-font.fnt`. It refuses an existing path it detects, and writes a version 2.0 font with all 256 glyphs empty. Both hosts warn before creation that the path check and write are separate: if another application creates the file between those steps, the write can replace it.
* **Character strip.** A 16 × 16 grid of the 256 slots in code order: slot *n* is in row ⌊*n* / 16⌋ and column *n* mod 16, and each button names its code and, for a printable character, the character. The strip is one tab stop. Left and Right move one slot, Up and Down move one row of 16, Home and End go to the first and last slot of the row, and Ctrl+Home and Ctrl+End go to slot 0 and slot 255. Choosing a slot is view state: it edits nothing and never marks the font unsaved.
* **Glyph grid.** The selected slot's glyph as an 8 × 8 grid, top row first and leftmost pixel first, the order of the [file](spec/formats/legacy/text-formats.md#font-toolkit-2-text). Two tools, **Draw** (the default) and **Erase**. With a pointer, press on a cell and drag across cells; releasing the pointer commits the whole stroke as one undoable edit, and Escape or a cancelled pointer discards the stroke unfinished. With the keyboard the grid is one tab stop: the arrow keys move the cursor, Space or Enter applies the tool to the cursor cell as one edit, and Delete or Backspace erases it. A stroke that changes nothing is not an edit. **Clear glyph** empties the selected glyph as one edit and is unavailable when it is already empty.
* **Preview.** A sample text (starting with a pangram), a size from 1 to 128, and **Bold**, **Italics** and **Underline** switches, drawn with the player's own bitmap text rule ([bitmap font ink](spec/engine/display-input-audio.md#reawakened-bitmap-font-ink)) and laid out as `text()` lays out a line: each line is one size tall, and a long sample wraps at words. The picture is white on a dark ground, and a zoom of 1× to 4× enlarges it without smoothing. The text, size, switches and zoom are view settings: changing them never edits, saves or dirties the font, and the saved glyphs carry none of them. The preview shows the font as it is now, saved or not, so an edited glyph appears in it at once.
* **Undo and redo.** The glyph panel has **Undo** and **Redo** buttons. From the grid, use Ctrl+Z and Ctrl+Y (or Ctrl+Shift+Z), or Cmd+Z and Cmd+Shift+Z on macOS. The controls use the same history as the host; one changed stroke, keyboard action, or Clear glyph is one step. **VS Code acceptance (owner, 2026-11-24):** ordinary native history works on the same stack. If VS Code refuses a second native command while the first is running, wait for the first to finish and retry. This [documented behavior](help/bitmap-font.md#saving-and-using-the-font) is accepted for T-65 under [ADR 0042](adr/0042-project-bitmap-fonts-use-shared-rendering.md), but [#3415](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3415) remains open.
* **Lifecycle.** Edits use the project's ordinary undo, redo, save, conflict and revert workflow, and the document is the font's own bytes plus its edits ([ADR 0022](adr/0022-shared-editor-authoring-contracts.md), D2: a format with a same-version writer). Save writes the stored header and all 2048 rows, so every glyph the author did not touch keeps its rows. A readable `.fnt` with a version other than 2.0, or one the writer cannot reproduce byte for byte, opens read-only with the reason and is never converted. A refused save keeps every glyph edit in the document, still unsaved, so Save can be tried again.
* **In the game.** A saved font in the project's `Font` folder is installed with the project's other fonts, and `font("name")` selects it by its file name ([project bitmap fonts](spec/engine/display-input-audio.md#reawakened-project-bitmap-fonts)).

---

## 8. Build & distribution tools (T-70 … T-74)

**T-70 Make package.** Package the game as one **distribution package** ([packaging and paths](spec/formats/packaging-and-paths.md#distribution-package-this-projects-own)) plus its **install descriptor**, with an output path: the project folder at the archive root, with `manifest.json { schema, main, index }` naming the main file and the game files. The package is what a player installs and opens; it carries no copy of the engine. The legacy self-running EXE is an **import** format only — we read one and never write one ([packaging and paths](spec/formats/packaging-and-paths.md#standalone-exe)).

**T-71 Pak file compiler.** Package the game as a single `.tpk` archive that an installed player opens. A rebuild's build step writes the same archive as its **distribution package** — a `.tpk`-compatible ZIP with `manifest.json { schema, main, index }` at the archive root ([packaging and paths](spec/formats/packaging-and-paths.md#distribution-package-this-projects-own)) — so the build is one step for the `.tpk` and the package.

**T-72 Create setup.** *Legacy:* A ZIP containing the game files plus a simple installer and uninstaller. *Reawakened:* The [14.6 setup ZIP](spec/formats/packaging-and-paths.md#reawakened-setup-delivery) contains the distribution package, descriptor and plain-text instructions; a compatible player app provides Install and Remove. No installer binary or signing is included. Native standalone installers are a separate decision.

**T-73 File-system upgrade.** Migrate a 2.x project layout (flat folders) into the 3.x project-folder structure.

**T-74 Third-party distribution guidance.** Which files the engine needs at runtime. For a **distribution package** that list is the manifest's `index` (`manifest.json { schema, main, index }`, [packaging and paths](spec/formats/packaging-and-paths.md#distribution-package-this-projects-own)): every game file except the manifest, each once, so a consumer builds the resolver's index without walking the archive.

---

## 9. Bundled utilities (T-80 … T-83)

**T-80 The Bard.** A stand-alone music and sound player for auditioning game audio. In Reawakened, open any audio asset read-only to play, stop and loop it, and see its length in seconds and ticks. A MIDI file can play against any bank: the game's default SoundFont, another SF2 or SF3 in the project, or the bundled bank. Choosing a bank here only affects the preview, never the game's settings. A SoundFont can also be opened on its own to test it: it lists the bank's instruments, plays a short test note for any of them, and plays any of the project's MIDI songs through that bank. With a SoundFont selected, the command **Use this SoundFont for the game** makes it the game's default bank (`defaultSoundFont`). That is an ordinary game-settings edit with undo and save, and the one preview action that changes the game.

**T-81 Built-in web browser.** Opened the Toolkit homepage and forums. This is obsolete; a rebuild should drop it.

**T-82 Registration and file association.** Associates Toolkit extensions with the editor and engine. A rebuild should do this per platform.

**T-83 Asset viewer.** New in Reawakened. Open an image or video asset read-only to see it without an editor. An image is drawn with the engine's own decoding, at crisp pixel zoom over a transparency checkerboard, with its dimensions; an animated GIF plays with the engine's frame timing. A colour key is not part of an image file, so the viewer shows the file's own transparency and can preview a chosen key as a view setting that is never saved. A video plays when the host can decode it. A file the viewer cannot show reports its name, size and the reason.

---

## 10. Cross-cutting editor behaviours worth keeping

* **Folder-aware pickers** everywhere: every file field knows its asset folder, accepts subfolders, and copies outside files in.
* **"Open the linked file" buttons** next to every file field.
* **Inline RPGCode** is accepted wherever a program file is expected.
* **Live previews:** animations, iso projection of tiles, and sprite vectors over frames.
* **Shared tileset browser** acting as a palette for the board, tile bitmap and animation editors.
* **Coordinate-system awareness** in every placement tool (grid snapping, iso rotation of rectangles, pixel-absolute toggle).
* **Non-destructive editing** of tilesets until confirmed. **Multi-level undo** on boards.

## 11. Parity priority for a rebuild

| Priority | Tools |
|---|---|
| **P0** (cannot author a game without) | Workspace + file tree, Main file editor, Board editor (tiles, layers, vectors, programs, sprites, images, properties), Program editor with test-run, Character, Item, Animation, Tile bitmap editors, packaging (T-70 equivalent) |
| **P1** | Tile editor, Tile grabber, Tileset editor, Bitmap font editor, Enemy, Special move, Status effect, Background editors, lighting/shading, auto-tiler, undo/clipboard, export image, legacy upgrade wizards |
| **P2** | Visual event builder, skin editor, Bard-style audio preview, setup builder, tutorials |
