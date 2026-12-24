# Editor UX review and decluttering strategy (December 2026)

This review records findings and proposals. Follow the [shared design language](editor-design-language.md#consistency-across-editors) for current component, placement and copy rules. Specific layout decisions still open below remain proposals.

> **Owner direction, 2026-12-10:** the [connected editor mockup](connected-editor/README.md) is the definition of the editor's UI. Its visual style is very clean, and every editor change should drive towards it. This review's principles are the rules that generalise the mockup to screens it does not show. The measured visual spec is in [The mockup's visual system](#the-mockups-visual-system) below. Recorded in [editor-design-language.md](editor-design-language.md#the-mockup-is-the-visual-reference).

Inputs:

- The browser editor on `main` (f3cf9b3a1), board `Meadow.brd` in the `meadow-walk` project: [current-board.webp](captures/ux-review-2026-12/current-board.webp).
- The [connected editor mockup](connected-editor/README.md) (2026-11-17), board and character views: [mock-board.jpg](captures/ux-review-2026-12/mock-board.jpg), [mock-character.jpg](captures/ux-review-2026-12/mock-character.jpg).
- An interactive walkthrough of the Tier 1 creator loop on 2026-12-10, in the browser editor built from the same commit (`pnpm browser:build`, served by `tools/browser/serve.mjs`), at 1440×900 and 1280×800 with a clean project. The walkthrough went: first launch, then New project, then painting a board, placing a sprite, the character editor, the menus and palette, and the bottom panels. Its captures are the `live-*.jpg` files in [captures/ux-review-2026-12](captures/ux-review-2026-12/).
- Code: `packages/editor-ui/src/shell.tsx`, `board-view.tsx`, `board-properties-view.tsx`, `run-control.tsx`, and `packages/editor-model/src/layout.ts` (`DEFAULT_WORKBENCH_PANELS`).

## Summary

We are not short of features, and the layout model is mostly right. The [design language](editor-design-language.md) already says where things belong, and the mockup shows the result. The clutter has three causes:

1. **Everything is on screen by default.** Each story added a visible surface (Tests, History, the Return button, the visit banner, the run-setup picker, the Lights shelf, the autotile notes), and nothing decides what is hidden until it is needed.
2. **The same thing has several homes.** For example, the current layer appears in four places, Save and Undo in two each, and there are two docking systems (the workbench docks and the board's own shelf).
3. **Panels explain instead of disclose.** Long paragraphs sit inline where the mockup has one label and a `?`.

Walking through the creator loop added a fourth cause, and it matters more than the first three:

4. **The editor speaks in storage terms, and the first run does not lead anywhere.** Board modes are named after file records (Vectors, Sprites). The inspector leads with "Stored slot" and "Remove slot and renumber", and game settings say "Stored in row 7". New project opens Game settings instead of the board. Picking a tile does not make it the brush. And I could not find any way to create an item or enemy (F15–F23).

The fix is a **visibility budget** and a **one-home rule**, applied first to the board editor and then to every editor through a review checklist. It is mostly about moving and hiding things, not removing features. Every action stays reachable through its registered command (ADR 0038).

## What the mockup does right

Compare the two board screens side by side.

| Area | Current editor | Mockup |
| --- | --- | --- |
| Header | Two bars: the page title bar, then the workbench bar. The bar holds the project, search, a Save icon *and* Save All, Run, a `Game start-up` picker, a pencil, and **Return to board**, which is always shown. | One bar: brand, project, search, Save All, **Run Game**. |
| Rows above the canvas | Tab strip with a lone `Split editor` button, the visit banner ("There is no visit to return from."), and a toolbar of about 25 controls. | Tab strip, then one toolbar of 6 labelled controls: **Select · Paint · Shape · Overlays · Board settings · Test Board**. |
| Left of the canvas | Navigator, the **Saved tests** panel (half the column, five paragraphs), then the board shelf: Scene outline, Layers, Tileset (with Curate, the source picker, the swatch strip, Select brush, Open artwork, a legacy 52-slot checkbox), Lights. | Navigator, then the board shelf: Scene outline with its groups, Layers inside it, and the Tileset sheet with one **Open artwork** button. |
| Right of the canvas | **Board settings** open by default: read-only size text, a paragraph on why resizing is not offered, an empty `Layer titles` box, background image fields. | The **Inspector follows the selection**: Old man, Shared definition, Activation, Placement, Advanced (collapsed). Board settings is a toolbar button. |
| Below the canvas | **Document history** open: storage use in KiB and MiB, checkpoint naming, a list of timestamps with byte counts. | Status bar only. |
| Canvas height at the captured size | About 53% of the window. | About 75%. |

The mockup is not free of problems (its kind labels are small, and Board settings has to fit somewhere). But it shows the target: **what you are editing, the tools for that task, and the selection, with nothing else open until asked for**.

## The mockup's visual system

Measured from the mockup's stylesheet (`connected-editor.html`, about 280 lines of CSS) and compared with ours (`editor-ui/src/tileset-art.css` tokens and the `tileset-browser.css` rules). These are the numbers to build towards.

### Colour: already close, except the borders

| Role | Mockup (dark) | Ours (dark) | Gap |
| --- | --- | --- | --- |
| App background | `--paper #0b1019`, `--chrome #101827` | `--tkr-bg-app #0d121d` | Close |
| Panel | `--panel #151e31` | `--tkr-bg-panel #151e31` | Same |
| Input fill | `--input #101928` (darker than the panel, so inputs read as wells) | `--tkr-bg-control #151e31` (same as the panel) | **Inputs only show up because of their border** |
| Text | `--ink #f2eee4`, `--muted #b4bed0` | `--tkr-fg-primary #f2eee4` | Same |
| Accent | `--accent #f4c85b` | `--tkr-accent #f4c85b` | Same |
| **Lines** | `--line #313e57`: **1.55:1** against the panel | `--tkr-border-subtle #596984`: **2.99:1** against the panel, used 86 times | **About twice as visible, on every divider, fieldset and card** |

So the palette is not the problem. The weight of the lines is. Our one border token was tuned to the 3:1 contrast that WCAG 1.4.11 asks for on the edges of controls, and was then reused for every decorative divider and card. The mockup separates the two: a quiet `--line` for dividers, and inputs that are visible because their fill is darker than the panel.

**Proposed tokens**

| Token | Purpose | Contrast | Value |
| --- | --- | --- | --- |
| `--tkr-divider` | Region and section dividers | Decorative, no minimum | The mockup's `#313e57` |
| `--tkr-border-control` | The edges of inputs, selects and bordered buttons | Keeps the 3:1 minimum | Today's `#596984` |
| `--tkr-bg-input` | Input fill | — | The mockup's `#101928`, darker than the panel |

Light, high-contrast and VS Code themes keep their own bridges, as today.

### Shape and size

| Element | Mockup | Notes for ours |
| --- | --- | --- |
| Body text | 14 px / 1.4, system UI | — |
| Field label | 11 px, muted, **above** the input, 6 px above and 4 px below | Labels are part of the field; there is no note under it. |
| Section heading | 13 px, weight 690. The document title is 20–24 px. | No uppercase eyebrow legends inside forms. |
| Section | **One 1 px top line, then 12 px padding. No box, no background.** | This replaces our boxed `fieldset` (F27). |
| Input and select | 31 px tall, 4 px radius, 7 px inner padding | — |
| Button | 29 px tall, 12 px text, 4 px radius. **Subtle** buttons have a transparent background. **Primary** is the gold fill with dark ink. | One primary per area. |
| Toolbar | 42 px, 5 px gaps, buttons with icon and label | — |
| Header | 51 px; a three-column grid: identity, search (235–372 px), actions; 12 px gaps | Principle 12. |
| Tabs | No box. The selected tab has a 2 px gold top edge and the panel fill. | — |
| Status bar | 29 px, 11 px muted text | — |
| Columns | 248 px navigator, flexible centre, 285 px inspector | — |
| Settings forms | Fields at most 430 px wide; references at most 450 px | F27. |
| Tree rows | 28 px, transparent border until hover | — |

### Spacing

The mockup's most common steps are 4, 6, 8, 12, 16 and 24 px. Use them as the scale: `--tkr-space-1` to `-6` = 4, 6, 8, 12, 16, 24, plus 32 for page padding. They replace the 19 raw values we use today (F28).

### Use the mockup as a test

Each editor PR that changes UI gets a side-by-side check against the mockup's screen for that editor, where one exists. The PR's captures show both. A visual difference from the mockup either moves the editor towards it, or is a deliberate change recorded in the design language. As the owner rules for goldens, the reference changes only on purpose.

## Findings

Priorities use the AGENTS.md scale. The creator loop (paint a board, place characters) is Tier 1, so clutter that makes it hard to find painting tools is raised one level.

| # | Finding | Evidence | Priority |
| --- | --- | --- | --- |
| F1 | **Return to board** is always in the header. With no visit in progress, pressing it adds a banner row: "There is no visit to return from." The control can only fail there. | `shell.tsx:272`; screenshot, header and the first row of the document | P2 |
| F2 | Two Save controls (the disk icon and **Save All**) and three dirty indicators (the tab dot, the status bar, the Save state). | Screenshot header and status bar | P3 |
| F3 | The run controls are three widgets (**Run**, the `Game start-up` picker, the pencil). The mockup has one **Run Game**, and **Test Board** in the board toolbar. | `run-control.tsx:100-166` | P2 |
| F4 | The **Tests** panel is part of the default layout. In a fresh project it starts as a collapsed header under the navigator. Once expanded, it takes half the left column with explanatory text, and at 1280×800 it pushes the Game tree up to about a third of the column. Saved tests are not part of the first-session creator loop. | `layout.ts:50` `tests … visible: true`; [live-board-1280.jpg](captures/ux-review-2026-12/live-board-1280.jpg) | P2 |
| F5 | **History** starts collapsed, but once opened it shows storage internals (bytes, KiB, "distinct timeline versions"). Its tabs and buttons do not use the shared styles. | Screenshot, bottom; `document-history-view.tsx` | P2 |
| F6 | The board toolbar has about 25 controls, mostly icon-only: the mode menu, up to 9 tools, 4 clipboard actions, Undo/Redo, zoom out/percentage/in, grid, overlays, the Layer picker, Autotile, lighting, More, and the inspector toggle. A new creator cannot tell Paint from Select at a glance. | `board-view.tsx:966-1031` | P1 (Tier 1: choosing the painting tool) |
| F7 | The current layer is in four places: the shelf **Layers** list, the toolbar **Layer** picker, the status bar, and **Layer titles** in the inspector. | Screenshot; `board-view.tsx:1007-1019` | P2 |
| F8 | Undo/Redo live in both the board toolbar and the global Edit menu and shortcuts. Clipboard actions (copy, cut, paste, select all) take four permanent toolbar slots. | `board-view.tsx:985-999` | P3 |
| F9 | On a fresh board the inspector correctly shows "Nothing selected" with **Board settings** collapsed. Once Board settings is opened, it stays open and fills the inspector with long prose ("Size and coordinate layout are read-only here…") and an empty `Layer titles` box. Selection is how a creator learns what the inspector is for, so settings should not take it over. | `board-properties-view.tsx:286`; screenshot, right; [live-board-fresh.jpg](captures/ux-review-2026-12/live-board-fresh.jpg) | P2 |
| F10 | The Tileset section mixes everyday actions (choose a tile) with rare ones (**Curate tilesets**, which sits above the source picker and looks like the main action; the legacy 52-slot checkbox; "Ordinary tileset."). The swatch strip is small. | Screenshot, the shelf | P2 |
| F11 | Explanatory paragraphs are inline in at least the Tests panel, the inspector, the Scene outline empty state, the autotile notes and History. The owner's help-text rule is for help and command descriptions, not for the text a panel shows permanently. | Screenshot; `board-view.tsx:1033-1043` | P2 |
| F12 | The headings are not on one scale. **Saved tests** and **Document history** are page-sized headings inside panels. The board shelf uses small summaries, and the inspector uses all-caps eyebrow labels. | Screenshot | P3 |
| F13 | **Split editor** sits alone at the right of the tab row, away from the tabs it acts on. | `shell.tsx:241-243` | P3 |
| F14 | The workbench has a right-hand **Tileset** dock, and the board editor has its own shelf and inspector. That is two docking systems with their own collapse controls (the toolbar's inspector toggle, the dock's collapse icon). The walkthrough showed this is worse than it looks on a board: for every document that is not a board (game settings, the character), the right column is the Tileset browser. Each tile there has its own **Select brush** and **More actions** buttons, followed by paragraphs about tileset editing. The mockup puts the selection's preview there instead (the character's map sprite). | `shell.tsx:179`, `layout.ts:51`; [live-character.jpg](captures/ux-review-2026-12/live-character.jpg), [live-game-settings.jpg](captures/ux-review-2026-12/live-game-settings.jpg) | P2 |

### Findings from the interactive walkthrough

These come from using the editor, not from the screenshot. They concern the creator loop more directly than F1–F14, so several are P1 under the Tier 1 rule.

| # | Finding | Evidence | Priority |
| --- | --- | --- | --- |
| F15 | **New project gave no progress feedback, and did not finish once.** With five starter options and **People and creatures extras** (373 files) ticked, **Create project** went disabled and nothing else changed for over 60 seconds. There was no progress, no message and no console error, and no project folder was written. With the same options minus the extras pack it finished in about 2 seconds. The first try used scripted ticks of the checkboxes rather than clicks, so it needs reproducing by hand before it is filed as a hang. Either way, a long create needs a visible progress message. | Walkthrough. Origin-private storage held only an older project afterwards. | P1, pending reproduction (Tier 1: new project) |
| F16 | **The New project dialog is a licence document.** By default nothing is ticked, so the result is an empty project. Each of the 9 options has a paragraph of file counts, paths and provenance ("Writes: 42 files (448 KB) in Bitmap (20), Boards (1)…"), and the buttons are below the fold at 1440×900. A first-time creator has to read all of it to get a board to paint on. | [live-new-project.jpg](captures/ux-review-2026-12/live-new-project.jpg) | P1 (Tier 1: new project) |
| F17 | **The first document after creating a project is Game settings,** not the start board. It labels every field "Stored in row N", puts ticket IDs in the section headings (`PROJECT (T-10)`, `STARTUP (T-11)`), asks for keys as "ASCII code" numbers, and opens with an "About this file" box about opaque input-settings blocks. The creator loop's next step is "paint a board". | [live-game-settings.jpg](captures/ux-review-2026-12/live-game-settings.jpg) | P1 (Tier 1: first-run path) |
| F18 | The page title bar has a permanent status line styled like a text box. After a project opens it reads "This browser may delete Review Quest from its storage…". The warning matters, but as a permanent line it becomes noise. It also duplicates the project name and makes the window two headers tall. | [live-game-settings.jpg](captures/ux-review-2026-12/live-game-settings.jpg) | P2 |
| F19 | On first launch, **Tip of the day** takes a full-height right column (about 40% of the window) to show one sentence. The welcome stage says "TK Reawakened IDE — Select New project in the Explorer on the left to begin." in small grey text, and the real starting actions are a stack of five equal-weight buttons in the left column. | [live-first-launch.jpg](captures/ux-review-2026-12/live-first-launch.jpg) | P2 |
| F20 | **There are two ideas of "the tile".** A new board's shelf says "Picked starter.tst tile 1", but painting is refused with "Choose a tile in the tileset browser first." That tile is only the keyboard cursor. Clicking a swatch makes it the brush, and the swatches are about 24 px wide in a strip that is mostly empty. This is the first thing a creator does on a board. | [live-board-fresh.jpg](captures/ux-review-2026-12/live-board-fresh.jpg); the walkthrough's paint attempt | P1 (Tier 1: paint a board) |
| F21 | **Board modes are named after storage:** Tiles, Vectors, Programs, Sprites, Images (keys 1–5). A creator who wants to place a villager, draw a wall or add an exit has to know that these are Sprites, Vectors and Programs. The mockup uses People & items, Geometry and Interactions. | Board mode menu | P2 |
| F22 | **Placing an NPC.** Sprites mode, then **Add sprite**, puts "Item 1" at the keyboard cursor cell, not where the creator points. The inspector leads with storage operations: **Stored slot**, **Move up**, **Move down**, **Remove slot and renumber**. It then shows `Multitask program override`, `Choose parallel program`, `Conditional activation`, and position fields that need **Apply**. The order (Name, Shared definition, When, Then, Only if, Placement) does match the mockup and the design language. The vocabulary and the placement of slot operations do not. | [live-sprite-inspector.jpg](captures/ux-review-2026-12/live-sprite-inspector.jpg) | P1 (Tier 1: place characters and NPCs) |
| F23 | **I could not find a way to create a character, item or enemy.** The File menu, the navigator's **New** menu and the palette (searching "new") offer Board, Animation, Program, Font, Animated Tile and Project. A sprite's **Item definition** field offers **Choose item** and **Open item**, with no **New item**, although `board-objects-view.tsx:531` defines that label. The Game tree hides categories with no files, so Items and Enemies do not appear at all. The creator loop needs items and a visible enemy. This needs confirming against the host's reference-creation wiring before it is filed; it may be a missing provider rather than a missing feature. | Walkthrough; `shell.tsx` `NEW_MENU`; `game-view.tsx:72` | P1, pending confirmation (Tier 1: items and battle) |
| F24 | A text grid of all 300 board cells (`·`, `starter.tst1`, …) sits permanently under the canvas. It is the keyboard and screen-reader route to the cells, which is worth keeping, but it is a view for people who need it, not default chrome. | Page text of the board; strip at the bottom of [live-board-fresh.jpg](captures/ux-review-2026-12/live-board-fresh.jpg) | P2 |
| F25 | **The File menu is a flat list of 24 items** with no separators. A legacy action comes first (**Upgrade a pre-vector board…**). Commands for the sprite editor (**Save the sprite graphics**, **Keep local sprite edits**, **Reload the sprite from disk**) are shown disabled. New, Save, Project and Import items are interleaved. | [live-file-menu.jpg](captures/ux-review-2026-12/live-file-menu.jpg) | P2 |
| F26 | **At 1280×800,** a common laptop size, the board toolbar wraps to two rows, the canvas gets about 35% of the width, and the inspector opens scrolled to its bottom (Only if, Placement) rather than its top. | [live-board-1280.jpg](captures/ux-review-2026-12/live-board-1280.jpg) | P2 |

### Findings on visual density and the header (owner feedback, 2026-12-10)

The owner looked at the Game settings view ([owner-game-settings.webp](captures/ux-review-2026-12/owner-game-settings.webp)) and said it has too many borders, does not feel spacious, and the header buttons are not organised. The causes are in the CSS:

| # | Finding | Evidence | Priority |
| --- | --- | --- | --- |
| F27 | **Everything is in a box.** One screen of Game settings has roughly 70 bordered rectangles. That count includes 5 fieldset boxes, one of them nested (Movement keys inside Project). It also includes a divider line under every field, every input, every button in the header and tile cards, and the tile cards themselves, which are boxes with boxed buttons inside a boxed grid. The main cause is one global rule: every `fieldset` in the editor gets a background, a 1 px border and a radius (`tileset-browser.css:126`). Any form grouped for accessibility is therefore drawn as a card, and a grouped form inside a grouped form is drawn as a card inside a card. The design language already says "No decorative card around every field. Use grouping headings and space…" and "Use spacing before decorative frames". The CSS does the opposite by default. | `tileset-browser.css:126-133`; [owner-game-settings.webp](captures/ux-review-2026-12/owner-game-settings.webp) | P2 |
| F28 | **There is no spacing system in practice.** The main stylesheet has 448 padding, margin and gap declarations, with 19 distinct raw values (0.125, 0.25, 0.375, 0.5, 0.625, 0.75 rem, 1px, 2px, …). Only 6 use a spacing token. The tokens `--tkr-space-1`–`4` are defined only inside `tileset-art.css`, not in the shared token set. Most gaps are 0.25–0.5 rem (4–8 px), so related and unrelated things sit the same small distance apart, and borders do the separating that space should do. The main stylesheet is also named `tileset-browser.css` although it is 4,990 lines of shell, board, character and settings styles, so nobody looks for global rules there. | `tileset-browser.css`; `tileset-art.css:55-58` | P2 |
| F29 | **The header is a row of identical boxes.** From left to right: ☰, the project button, search, a Save icon, **Save All**, **Run**, the `Game start-up` picker, a pencil, and **Return to board**. Every control has the same border, height and weight except Run. Nothing shows which controls belong together, and the spacing between them is the same everywhere. The most important actions are not at the edges, while Return to board, the least-used control, takes the far right edge. The brand and a monospace status box take a whole row above it, and the dock-toggle icons take part of a third row beside the tabs. So the window has about three rows of chrome before any content, where the mockup has one. | `index.html:66-80`; `shell.tsx:243-273`; `workbench.tsx:211`; screenshot | P2 |

| F30 | **The editor reads like a government form.** The owner's words: "All the text that lives everywhere makes it feel like a DMV or government document." Game settings is the extreme case. Every field has a "Stored in row N." line under it, generated for all fields at `game-settings-form.tsx:150-153`. A field the file version cannot hold instead gets "Not stored by this file (minor 3; … needs minor 4). The engine uses …". Every section heading carries its ticket ID, from `game-settings-form.tsx:541` (`${category.label} (${category.feature})`, which renders as `PROJECT (T-10)`). Each field's `aria-describedby` points at that storage note, so a screen-reader user hears "Stored in row 7" on every field; the noise is worse there, not better. The same register shows up across the editor: the 74 views render 490 `<p>` elements, and the New project dialog lists file counts, folders and licence text for each option (F16). The creator is asked to read how the file is laid out, when they only want to set a value. | `game-settings-form.tsx:150-153, 541`; [owner-game-settings.webp](captures/ux-review-2026-12/owner-game-settings.webp) | P2 (P1 on Game settings, which is the first screen after New project, F17) |

What already works and should be kept:

- The character editor is close to the mockup: section tabs, Identity, Starting stats grouped as level, health and combat, and a profile picture.
- The sprite inspector follows the design language's Name, When, Then, Only if order.
- The palette finds commands and files quickly.
- The Game tree shows the kind of each file.
- Saved and unsaved state is truthful everywhere I looked.

## Strategy

### Principle 1: visibility budget

A surface is **shown by default** only if a creator uses it in almost every session of the Tier 1 loop. Everything else opens **on request** (from a menu, the palette or a toolbar button) or **when the task needs it** (a failed test opens Tests; a visit shows Return).

Default budget for a document window:

- **Header:** one row.
- **Left:** the navigator (Game or Files).
- **Centre:** tabs, one task toolbar, the document, and a one-line status bar.
- **Right:** the inspector for the current selection.
- **Bottom:** nothing. Tests, History, Problems and Output share one bottom panel as tabs, closed by default.

### Principle 2: one home per thing

Every control or piece of state has one place to set it. Other places may *show* it read-only, but only if that helps.

| Thing | Its home | Remove from |
| --- | --- | --- |
| Current layer | The Layers list in the shelf | The toolbar Layer picker (the status bar keeps a read-only label) |
| Layer titles | Rename in place in the Layers list | Inspector text box |
| Save | **Save All** in the header, plus `Ctrl+S` for the active document | The separate disk icon (it can live in the File menu) |
| Undo/Redo | The Edit menu, shortcuts, and the palette | The board toolbar (keep it only for hosts that have no global Edit, where the code already shows a note instead) |
| Running the game | **Run Game** split button. Its menu holds the start-up setups and **Edit setups…** | The separate picker and pencil |
| Testing this board | **Test Board** in the board toolbar | — |
| Tilesets | The board shelf's Tileset section, while a board is open | The workbench right dock (keep it only for documents that have no shelf) |

### Principle 3: frequency tiers

Sort each editor's actions by how often a creator uses them, and place them accordingly.

| Tier | How often | Where it goes | Board examples |
| --- | --- | --- | --- |
| A | Every minute | Labelled in the toolbar, with shortcut keys | Mode, Select, Paint, Erase, Fill, zoom |
| B | Every session | One click: a menu, a split button, or a section in the shelf or inspector | Rectangle and Line (inside the Paint menu), Overlays, Grid, Autotile, Board settings, Test Board |
| C | Rarely, or expert | The `⋯` menu, the palette, an **Advanced** section, the right-click menu | Curate tilesets, legacy 52-slot order, export board image, copy/cut/paste as buttons, history checkpoints |

Every action keeps its registered command (ADR 0038), so moving it to Tier C never makes it unreachable. Search finds it, and its shortcut still works.

### Principle 4: the inspector follows the selection

With something selected, the inspector shows that thing, as in the mockup. With nothing selected, it shows a short summary of the document (name, size, layer count) and an **Edit board settings** button that opens the settings in the inspector, with a way back. Read-only explanations go behind `?` help tips.

### Principle 5: show controls only when they apply

Show a control only when it can do something:

- **Return to …** appears as a link in the context trail while a visit is in progress. It never sits permanently in the header.
- Autotile notes collapse into one status line. The full text is behind its `?`.
- Split view is an icon in the tab-row overflow, or the palette and View menu.

### Principle 6: say a thing once, then put the rest behind `?`

**Superseded by owner direction, 2026-12-20:** the binding [interface copy and progressive disclosure](editor-design-language.md#interface-copy-and-progressive-disclosure) contract limits product-authored UI labels and messages to three words and prohibits full sentences, including in empty states and disclosed interface content. Full explanations belong in documentation outside the interface.

### Principle 7: one visual scale

Panel headings use one size. Page-sized headings are for document titles only (like **Mira Vale** in the mockup). Every panel, History and Tests included, uses the shared button, tab and segmented-control styles from story 11.23.

### Principle 8: name things after what the creator is doing, not how they are stored

Labels describe the creator's intent: **People & items**, **Walls**, **Exits and events**, **Starting key: Enter**. Storage facts (row numbers, slot numbers, "multitask", ASCII codes, ticket IDs such as T-10) belong in an **Advanced** or **Stored record** section, or in help. They do not appear in the default view. Storage-level operations, such as reordering or renumbering slots, go in the `⋯` menu of the item they act on. ADR 0009 already says 3.1 is a compatibility layer and not the model; this applies that rule to labels.

### Principle 9: the first run ends on a board with a brush in hand

Each step of the first run leads to the next action in the creator loop:

- **Welcome:** a short welcome card on the stage with New project, Open, the tutorial and the tip. No separate tip column.
- **New project:** three presets (**Blank**, **Starter**, **BASIC DEMO!**), with **Customise contents…** for the detailed list. Provenance moves into the copied Notices and a details line.
- **After creating:** open the start board, not Game settings. The start tileset's first tile is already the brush.
- **Making things:** **New character**, **New item** and **New enemy** are commands in the New menu and the palette. The Game tree shows every category, including empty ones, each with an **Add** action.
- **Anything slow:** a step that takes more than a moment shows what it is doing.

### Principle 10: space and type do the grouping; borders are for real boundaries

Use borders only for:

- regions of the window: docks, the tab strip, the stage edge;
- controls a creator can type into or press: inputs, buttons;
- floating surfaces: menus, dialogs, popovers.

Groups inside a form are separated by a heading and space, not by a box.

- **Fieldsets carry no frame by default.** The global rule keeps `fieldset` for accessibility and drops the background, border and padding. A legend becomes a small section heading. A boxed group is an opt-in class (`tkr-card`) for the rare case that needs one, such as a preview tile. Nested cards are never used.
- **No divider under each field.** Fields are separated by row spacing alone.
- **Quiet buttons.** Secondary and toolbar buttons are borderless (ghost) until hovered or focused, as in the mockup's Save All and toolbar. One primary filled button per area, such as Run Game. Bordered buttons are for dialogs and forms that submit something.
- **A shared spacing scale**, in shared tokens and used everywhere: 4, 8, 12, 16, 24 and 32 px (`--tkr-space-1` to `--tkr-space-6`). As a rule of thumb, related items are 4–8 px apart, fields in a group 12 px, groups 24 px, and the edge of a document has 24 px of padding. Raw values in feature CSS are refused in review except for pixel-art and canvas geometry.
- **Readable form widths.** A form does not stretch across a 1,400 px column. Settings and record forms use one column up to about 640 px, or two columns when the groups are independent.

Applied to Game settings, this means:

- **Fields:** the "Stored in row N" lines and "(T-10)" are removed (see Principle 11).
- **Notice:** the About box becomes one line with a `?`.
- **Groups:** Project and Start-up become plain headings with space between them.
- **Keys:** the ASCII fields become key pickers.

The view loses about half its boxes and gains room without hiding anything.

### Principle 11: write for a game maker, not an auditor

The editor should read like a creative tool, not a form to file. Text earns its place on screen only if it helps the creator decide or do something now.

- **Never in the default UI:** where a value is stored (file rows, bits, slots, byte counts, format minor versions), ticket or spec IDs (T-10, E-xx), licence and provenance detail, or how the code works. People maintaining the engine can see these in a developer view, such as **View → Show storage details**, which is off by default and never on in shipped defaults. Creators reach them through help. ADR 0009 is the model here: 3.1's storage is a compatibility layer, not what the creator works with.
- **A clear label stands alone.** **Game title** needs no hint underneath.
- **Warnings appear beside affected fields.** Show **Unsupported setting** only when the chosen format cannot save that setting. Keep any consequence visible before saving.
- **Use familiar values.** Show **Enter** in the key picker and **Keyboard movement** for the setting. Keep storage codes in documentation.
- **Link to help.** Full explanations go in documentation. The link and tooltip follow the [copy rule](editor-design-language.md#interface-copy-and-progressive-disclosure).
- **Screen readers get the same quiet.** `aria-describedby` points at real hints and errors, never at storage notes.

### Principle 12: the header is three groups, aligned to the edges

A header reads as three groups, left, centre and right, with space between the groups and none of the same-weight boxes inside them.

```
┌ [TKR] Review Quest ▾ │            [ Search files & commands…  Ctrl+Shift+P ]            │  ● Saved   Save All   [▶ Run Game ▾] ┐
└───────── where am I ─┴────────────────────────── find / do ──────────────────────────────┴───────────── state and play ─────────┘
```

- **Left, "where am I":** the brand mark and the project menu. The ☰ application menu merges into the project menu, or sits as a borderless icon beside the brand.
- **Centre, "find or do anything":** the search box, centred in the window.
- **Right, "state and play":** the save state as text (`● Unsaved` or `Saved`), **Save All** as a quiet button, and **Run Game ▾** as the only filled button, at the very right. Its menu holds the start-up setups and **Edit setups…**.
- **Gone from the header:** the second title row (the brand moves into the header; the storage warning becomes a one-time notice, F18), the separate Save icon, the setup picker, the pencil, and Return to board (it becomes a context link shown only during a visit, F1).
- **Dock toggles** move into the header's right group, or into the docks' own edges. They no longer take part of a row beside the tabs.
- **Split editor** becomes an icon at the end of the tab strip.

The result is one row of chrome instead of about three. The canvas or form starts about 80 px higher at the same window size.

## Audit: edits, saves and global actions (2026-12-10)

The owner asked for global actions that are "clear and consistent". This audit checks every editor against the [one rule for edits and saves](../editor-features.md#focused-editor-actions):

- An edit goes into the open document as one undo step. A choice goes in at once; typed text goes in when its field is left.
- Only Save, Save All or autosave writes a file.
- A separate Apply is allowed only for a change that is previewed or reviewed first.

### What already follows the rule

- **One Save in the workbench.** Every editor's own Save button carries `data-editor-save` and is hidden in the workbench (`.tkr-workbench [data-editor-save] { display: none; }`). The header Save and Save All are the only ones a creator sees. Standalone mounts keep their own button, as [editor features](../editor-features.md#focused-editor-actions) allows.
- **Forms that commit on leaving a field:** character, item and enemy authoring, battle data (special moves, status effects, fight backgrounds), and now Game settings.
- **Previewed or reviewed proposals, where Apply is correct:**
  - tile effects and tile image crop;
  - artwork effect preview, crop, quarter-turn, and move or copy;
  - lighting **Convert to shading**;
  - the eight-direction walk assignment wizard (it shows a table of what changes);
  - script workflow **Apply to N programs** (it changes several files);
  - tileset curation preview;
  - picked arrival and player start (picked on the canvas, then confirmed);
  - scene-pack placement.

### What breaks the rule

| ID | Where | What happens | Rule says |
| --- | --- | --- | --- |
| A1 | Board object inspector (`board-objects-view.tsx`) | The object's fields are a draft; **Apply** (`board.object.apply`) commits them, and **Discard draft** drops them. | Each field commits on leaving it; no Apply. |
| A2 | Board properties (`board-properties-view.tsx`) | The same: **Apply** (`board.settings.apply`) and **Discard properties draft**. | Each field commits on leaving it; no Apply. |
| A3 | Artwork source properties (`artwork-source-view.tsx`) | Each property has its own **Apply** button. A status line warns "Unapplied field changes will not be saved", with **Discard unapplied changes**, and Save is disabled while any draft exists. | Each field commits on leaving it. |
| A4 | Native clip (`native-clip-view.tsx`) | Per-field buttons **Set canvas width**, **Set canvas height** and **Apply delay**, plus **Discard unapplied changes**. | Each field commits on leaving it. |
| A5 | Sprite movement timing (`sprite-view.tsx`) | A two-field form submitted with **Apply timing**. | Each field commits on leaving it. |
| A6 | Native geometry shape (`native-geometry-view.tsx`) | A point list edited as a draft, then **Apply shape** or **Cancel draft**. A shape part-way through editing may be invalid as a whole, so this can be kept as a proposal, but its words should match A8. | Keep as a proposal, with consistent words. |

### Words that differ for the same thing

| ID | Action | Names in use today | Proposed one name |
| --- | --- | --- | --- |
| A7 | Save the focused document | Header icon "Save active editor"; command "Save Active Document"; board "Save Board"; sprite "Save sprite" / "Save the sprite graphics"; tile animation "Save" | **Save** |
| A8 | Save every dirty document | Button "Save All" (tooltip "Save every open document"); command "Save All Open Documents" | **Save All** |
| A9 | Go back to the file on disk | "Revert Active Document"; dialog button "Revert" | **Revert to Saved** |
| A10 | Close | "Close Active Tab"; dialog "Don't save" | **Close Tab** (dialog: Save / Don't Save / Cancel) |
| A11 | Throw away text the file cannot store | "Discard unapplied text" (battle data, [ADR 0022 D16](../adr/0022-shared-editor-authoring-contracts.md#d16--typing-in-a-form-field-is-an-edit-3385)); "Discard unapplied changes" (artwork, clip); "Discard draft"; "Discard properties draft"; Game settings has none (correct it or undo) | One shared action, using D16's name, **Discard unapplied text**, offered beside the field in every form, Game settings included |
| A12 | "Save" for things that are not saving the document | "Save PNG" (an export), "Save Tile to Tileset" and "Save Imported Tiles to Tileset" (they edit another document), "Save selection as brush" (makes a brush) | Keep **Save** for writing the document's file: **Export PNG…**, **Copy Tile to Tileset**, **Copy Tiles to Tileset**, **Make Brush from Selection** |

### Undo that does not behave the same everywhere

- **A13. Ctrl/Cmd+Z in a field is the browser's text undo, not document undo.** The web host skips Undo and Redo shortcuts whose target is an input or text area (`host-web/src/document-actions.ts`). In a form editor focus is nearly always in a field, so Ctrl+Z seldom undoes the last committed change; after Tab it reaches the next field instead. Proposal: when the focused field holds no uncommitted text, Ctrl+Z runs document Undo; while it holds typed text, the browser's text undo runs. The Edit menu is unchanged.
- **A14. Tileset curation has its own undo stack** ("Undo curation draft", "Redo curation draft", "Discard accepted unsaved curation"), separate from the document's Undo. It is a reviewed proposal, so a draft is allowed, but its undo should either be the document's or say plainly that it is the preview's. *Decided 2026-12-23 (#5021): it keeps its own history as the preview's undo, and its buttons say **Undo curation** and **Redo curation**.*
- **A15. Each view writes its own saved/unsaved status** ("All changes saved" in Game settings, " Unsaved changes." beside battle data's hidden Save, nothing in others). The tab's dirty marker is the one place the workbench should report it; per-view status lines repeat it in different words.

### Order of work

Filed 2026-12-10 as [Epic 35](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5012) (stories #5013–#5023; `_bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-edit-save-model/`). The epic shares the field model first (35.1), so the form conversions reuse one helper.

1. A7–A10 and A12: rename only (command labels, header, menus, help). Low risk, and it makes every later change read consistently.
2. A1–A5: convert to per-field commit, using the Game settings pattern (typing is marked in the input capture phase; commit on change; settle before a save; an invalid value stays and refuses the save).
3. A11: one shared **Discard unapplied text** control beside an invalid field, Game settings included.
4. A13: the Ctrl/Cmd+Z rule in fields, in every host.
5. A14 and A15: after the owner decides (decisions 12 and 13 below).

**Done, 2026-12-23.** A1 to A15 are built. A last check of every editor against the rule found forms this audit had missed or had listed as already following it, and they were converted too:

- character, item and enemy authoring dropped or kept back a value the file cannot store, had no Discard, and special moves needed **Apply** ([#5400](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5400));
- animation, tile bitmap, tile animation, board light, and sprite file name and polygon fields ([#5400](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5400));
- the visual event cards of a program, which had **Apply message**, **Apply condition**, **Apply placement** and one Apply for each command ([#5401](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5401)).

`packages/editor-ui/test/one-save-rule.test.ts` runs the same check on the definition, animation and tile forms.

## Target board layout

```
┌ ☰  TK Reawakened · meadow-walk ▾ ─────── [ Search files & run commands…  Ctrl+Shift+P ] ──── ● Unsaved · [Save All] [▶ Run Game ▾] ┐
├ Game | Files ┬ MeadowWalk.gam  Meadow.brd •                                                                         ⋯ ─┬ Inspector ───────────┤
│ Meadow walk  │ [Tiles ▾] │ Select  Paint▾  Erase  Fill │ Overlays▾  Grid │ − 100% + │ Board settings  ▶ Test Board  ⋯ │ (selection)          │
│ ▾ Boards     ├ Scene ──────────┬──────────────────────────────────────────────────────────────┤  Nothing selected.   │
│   Meadow     │ ▾ Layers        │                                                              │  Meadow · 20×15 ·    │
│ ▸ Characters │   ◉ Ground   👁 │                                                              │  2 layers            │
│ ▾ Tiles      │   ○ Detail   👁 │                       BOARD CANVAS                          │  [Edit board settings]│
│   starter    │ ▸ Objects (0)   │                                                              │                      │
│ ▸ Programs   ├ Tileset ────────┤                                                              │                      │
│              │ starter.tst ▾   │                                                              │                      │
│              │ [▦▦▦ tiles  ]   │                                                              │                      │
│              │ Open artwork  ? │                                                              │                      │
├──────────────┴─────────────────┴──────────────────────────────────────────────────────────────┴──────────────────────┤
│ 20 × 15 · Layer: Ground · Col 9, Row 7 · Brush: starter #1 · Autotile off                           Tests · History ▴ │
└──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

What changes:

- The header is one row. **Return to board**, the separate disk icon, the run-setup picker and the pencil are gone from it.
- The board toolbar goes from about 25 controls to about 12 visible, grouped as: mode | tools | view | zoom | board actions.
- The shelf merges Scene outline and Layers, as the mockup does. Tileset sits under it. Lights moves into the Lights *mode* rather than a permanent section.
- Tests and History are tabs in a closed bottom panel. The status bar shows that they exist and opens them.
- The workbench Tileset dock is not shown while a board is active.

## Applying it beyond the board

The same rules apply to the other editors. The mockup's character view is the model for forms: a page title, section tabs for one resource (Overview, Appearance, Moves, Equipment, Progression, Advanced), everyday fields first, and a preview in the inspector.

Use the [shared review checklist](editor-design-language.md#validation-and-contribution-rule) and [default visibility guidance](editor-design-language.md#default-visibility-and-placement). These replace the earlier proposal to hide every unavailable control.

## Plan

Rough order. Each phase can ship on its own, and each item is small enough for one ticket.

**Phase A: first-run and creator-loop fixes. These come first because they are Tier 1 (P1).**

- Reproduce F15 by hand. Whether or not it hangs, show progress for project creation. (F15)
- Turn New project into presets, with **Customise contents…** for the detailed list. (F16)
- After creating a project, open the start board with a brush chosen. (F17, F20)
- Make one tile idea: choosing a tile makes it the brush. Make the swatches larger. (F20)
- Confirm F23. Then add **New character**, **New item** and **New enemy** commands, show empty Game categories with **Add**, and offer **New item** in the sprite reference field. (F23)
- Sprite inspector: place the sprite where the creator clicks; move the slot operations into `⋯`; rename `Multitask` and `Conditional activation` in creator terms; apply position changes live. (F22)
- Game settings: put row numbers and ticket IDs behind Advanced; replace ASCII codes with a key picker. (F17)

**Phase 0: quick wins. Mostly default changes and moving controls, low risk.**

- Hide Tests by default and move Tests and History into one bottom panel group (`DEFAULT_WORKBENCH_PANELS`). (F4, F5)
- Show Return to board only during a visit, and drop the "no visit" banner. (F1)
- Fold the run-setup picker and pencil into a Run Game split button. (F3)
- Remove the duplicate Save icon. (F2)
- Move Split editor into the tab-row overflow. (F13)
- Replace the title-bar status line with a one-time storage notice, plus a marker in the project menu. (F18)
- Turn Tip of the day into a card on the welcome stage. (F19)
- Add separators to the File menu, put legacy actions last, and move editor-specific commands into their editor's menu. (F25)
- Make the cell grid under the board an opt-in view, for example **View → Cell list**. (F24)

**Phase 1: board editor reorganisation (creator loop).**

- Regroup the toolbar into tiers: labelled mode and main tools, Paint shapes in a menu, clipboard and expert actions under `⋯`. (F6, F8)
- Give layers one home: the Layers list, with renaming in place; remove the toolbar Layer picker and the inspector Layer titles. (F7)
- Make the inspector follow the selection, with a document summary when nothing is selected. (F9)
- Clean up the Tileset section: a bigger sheet, and Curate and the legacy order under `⋯` or Advanced. (F10)
- Rename the board modes for what the creator is doing. (F21)
- Give the right column to the inspector or a preview for every document. The Tileset browser appears only where tiles are chosen. (F14)
- Fit the toolbar on one row at 1280 wide, and open the inspector at its top. (F26)

**Phase 2: copy and visual consistency.**

- Split the border token into `--tkr-divider` (the mockup's quiet line) and `--tkr-border-control` (3:1, for control edges only), and give inputs the mockup's darker fill. This is a token change, and it alone brings most screens visibly closer to the mockup. (F27) **Prototyped 2026-12-10:** see [token-compare-settings.jpg](captures/ux-review-2026-12/token-compare-settings.jpg) and [token-compare-board.jpg](captures/ux-review-2026-12/token-compare-board.jpg). Buttons were also moved from the strong control edge to the quiet divider, as the mockup's `.btn` does. Art grids and checkerboards keep a visible `--tkr-grid-line`. VS Code keeps its old control edge.
- **Done 2026-12-10** (with the Game settings item below; see [sections-compare-settings.jpg](captures/ux-review-2026-12/sections-compare-settings.jpg) and [sections-compare-character.jpg](captures/ux-review-2026-12/sections-compare-character.jpg)): remove the frame from the global `fieldset` rule; add an opt-in `tkr-card`; remove the per-field dividers. One CSS change removes most of the boxes on every form. (F27)
- Move `--tkr-space-*` into the shared tokens, add 24 and 32 px steps, and replace raw spacing values editor by editor. Split `tileset-browser.css` into shell, form and per-editor stylesheets so global rules are easy to find. (F28)
- Make toolbar and secondary buttons quiet, with one filled primary button per area. (F27, F29)
- Rebuild the header as three groups in one row, as Principle 12 describes. (F29, with F1–F3 and F18)
- **Done 2026-12-10:** Game settings is laid out like the character editor (owner: "the game settings laid out just like the character editor would make perfect sense"): a section list with one section shown, and a problem count on a section's name. Apply and Cancel are gone (owner: "Yes, drop them"): fields commit as one undo step each, the way character fields do, and Save is the only write. See [settings-compare-sections.jpg](captures/ux-review-2026-12/settings-compare-sections.jpg).
- **Done 2026-12-10, except key pickers and storage details:** Game settings: remove the "Stored in …" lines and ticket IDs from the default view and from `aria-describedby`; show the "not stored by this version" warning only on affected fields; limit the form width; use key pickers. (F17, F27, F30)
- Add **View → Show storage details** (off by default) for people who maintain the engine, so storage facts have somewhere to go. (F30)
- Do a copy pass on every view against Principle 11's budget, starting with the creator loop: New project, Game settings, board, sprite inspector, character, item, enemy. (F11, F16, F30)

- Remove inline paragraphs from the inspector, autotile notes, Tests, History and empty states. Link to documentation where needed. (F11)
- Put every panel heading on one scale, and restyle History and Tests with the shared components. (F12, F5)
- Hide storage figures in History behind its details. Show creators "Saved versions", not KiB.

**Phase 3: make it stick.**

- Link the PR template to the [shared checklist](editor-design-language.md#validation-and-contribution-rule).
- Add a test that fails when a panel's `visible` default changes, so the default layout becomes a deliberate decision, like a golden.
- Walk each editor (character, item, enemy, program, tileset art, settings) against the checklist and file one ticket per editor.

## Decisions for the owner

1. ~~**Is the mockup the target for layout?**~~ **Decided 2026-12-10:** the mockup is the definition of the UI, both layout and visual style.
2. **Visibility budget:** do you accept "navigator, document, selection inspector; bottom closed" as the default for every editor?
3. **Saved tests:** should they leave the default left dock and join a closed bottom panel? This changes the current `DEFAULT_WORKBENCH_PANELS` choice.
4. **History:** is it acceptable to show versions without storage figures by default, with the figures moved to the panel's details?
5. **Board toolbar:** is a labelled mode-and-tools toolbar of about 12 controls acceptable, with the clipboard buttons and Undo/Redo moved off it (they stay as commands and shortcuts)?
6. **Creator vocabulary:** may the board modes and inspector fields be renamed for the creator's intent (People & items, Walls, Exits and events), with the 3.1 names kept in help and the Stored record section?
7. **First run:** should New project offer presets, and should it open the start board rather than Game settings?
8. ~~**Borders and spacing:**~~ **Accepted 2026-12-10** (the owner asked for the next step after the token prototype). Do you accept Principle 10? That means fieldsets with no frame by default, no per-field dividers, quiet secondary buttons and a shared spacing scale. It changes the look of every form at once, so the visual captures need refreshing afterwards.
9. ~~**Storage text:**~~ **Accepted 2026-12-10** for Game settings. Do you accept Principle 11? Storage locations, ticket IDs and provenance leave the default UI completely, and are kept only in help and an opt-in **Show storage details** view.
10. **Header:** do you accept the three-group single-row header in Principle 12? It folds ☰ into the project menu and moves the dock toggles into the header.
11. **Filing:** should F15 and F23 be filed as `bug` issues now, under the epic they belong to, once reproduced? The other findings would become stories under one UX cleanup epic.
12. **Status lines (A15):** may per-view "All changes saved" / "Unsaved changes" text go, leaving the tab's dirty marker as the one indicator?
13. **Undo in fields (A13):** should Ctrl/Cmd+Z in a field with no typed draft run document Undo?
14. **Action names (A7–A12):** do you accept the proposed names: Save, Save All, Revert to Saved, Close Tab, Export PNG…, Copy Tile to Tileset, Make Brush from Selection?
