# Definition authoring workspace

Story 29.1 ([#2962](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2962)) in Epic 29 ([#2968](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2968)). This page is the implementable contract for how a shared definition (a character, a board NPC, a piece of equipment, a usable item or an enemy) is laid out when it is open in an editor tab. It consumes the shared design language ([editor-design-language.md](editor-design-language.md)) and its delivered styles ([editor-style-delivery.md](editor-style-delivery.md)). It adds no palette, document store, Save system or file format.

It also resolves the first-view problem in [#2959](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2959): opening a character used to show every sprite stance and file path before its name and starting stats.

## What exists today (inventory, 2026-12-06)

| Example | Document | What can be edited now | Missing, and who owns it |
| --- | --- | --- | --- |
| Party character | `.tem` | Everything in T-50 to T-54: name, starting stats, profile picture, script-variable bindings, special-move category and 200 move slots, equipment slots, level progression, plus T-52 sprite graphics | Linked-file visits for level-up programs and moves (#2609), and comparison views: 29.4. The bounded level preview is delivered by 29.5 ([character-progression-preview.md](character-progression-preview.md)). |
| Board NPC | `.itm` used as a board sprite | T-52 sprite graphics only | Board behaviour (multitask and activation programs): 29.7 (#1722) |
| Equipment | `.itm` | T-52 sprite graphics only | Equip slots, bonuses and programs: 29.7 |
| Usable item | `.itm` | T-52 sprite graphics only | Menu, battle and board use, prices and key-item flag: 29.7 |
| Battle enemy | `.ene` | None: there is no enemy document editor yet | The whole T-56 enemy editor: 29.8 (#1734) |

Characters are therefore the only family with enough real fields to validate section navigation. The item layout below is honest about the single section it has today. The NPC, equipment, usable-item and enemy emphasis rules are the contract that 29.7 and 29.8 implement. They are not shown as working here.

## Anatomy

A definition editor has four parts, top to bottom:

1. **Identity header.** The definition's display name (or "Untitled character" / "Untitled item"), its kind, and its file path in monospace. A character also shows a small profile-picture thumbnail when one is set. The header also carries document-level notices that must be seen from every section: an external-change conflict and a failed save. Each notice says where to resolve it and offers a command that goes there.
2. **Section navigation.** A short list of named tasks for this one document. It is internal navigation, visually lighter than the host's document tabs, and never opens another document. When a definition has only one section, the navigation is not shown.
3. **Section panel.** The controls for the selected task. Only one panel is visible at a time; the others stay mounted and hidden, so nothing typed in them is lost (see *Behaviour*).
4. **Status line.** Below every section: the note that linked programs and move files are opened from the project tree (#2609), then the existing per-editor status text ("Character change recorded…", "Unsaved sprite changes."), unchanged.

### Character sections

The order puts everyday work first. Every existing control stays reachable; nothing is removed or renamed.

| Section | Contents (feature ID) | Why it is here |
| --- | --- | --- |
| **Overview** (default) | Character name; profile picture reference, its Choose buttons and preview; starting stats: experience, HP, max HP, DP, FP, SMP, max SMP, level (T-50) | Naming a hero and setting starting values is the most common task, so it is what a character opens on |
| **Appearance** | The shared sprite graphics editor: walk and idle directions, battle stances, custom stances, movement timing, collision and activation bases, and its Save sprite action (T-52) | Large and visual; it no longer pushes everyday fields off the first screen |
| **Moves** | Special-move category, "Character has special moves", the move-slot editor (T-51) | One task: what this character can do in battle |
| **Equipment** | Ten accessory slot names and six body-slot switches (T-53) | Which slots this character has |
| **Progression** | First level-up experience, experience increase, maximum level, HP/DP/FP/SMP growth, level-up program and its picker, level-up type, and the bounded level preview (T-54; [character-progression-preview.md](character-progression-preview.md)) | How the character grows and what the settings produce |
| **Advanced** | The nine script-variable bindings (T-50 *Advanced*) | Real technical depth that common work does not need. Values are kept even while the section is hidden. Renaming the character never changes these bindings |

This six-section grouping was the hypothesis in [editor-design-language.md](editor-design-language.md#focus-and-navigation). 29.1 validates it against the character's actual fields. It is the delivered default, not a new document model.

### Character Overview in detail (story 29.2, [#2963](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2963))

**Identity.** The character name, with one line of help: it is the name shown in menus and battle, and changing it never changes the script variables in Advanced.

**Starting stats.** The eight starting values (field 13 of [the layout](../spec/formats/character.md#layout)) in four labelled pairs. The current value comes first and the maximum second:

| Group | Fields |
| --- | --- |
| Level and experience | Level, Experience |
| Health | Health (HP), Maximum health (max HP) |
| Special-move power | Special-move power (SMP), Maximum special-move power (max SMP) |
| Combat | Defence (DP), Fighting power (FP) |

The field labels keep their plain name with the legacy abbreviation in brackets. The view adds no limit of its own and no rule linking a value to its maximum. It applies the ranges the document already enforces: every value is a whole 32-bit number, and Experience, Level and both maximums cannot be negative.

**Field errors.** When a number field loses focus holding text that is not a whole number in its range, the view:

- marks the field invalid (`aria-invalid`);
- shows the reason directly under the field, linked to it by `aria-describedby`, for example *Enter a whole number from 0 to 2147483647.*;
- submits nothing, so no zero, clamped value or partial change reaches the document.

The typed text stays in the field so the author can correct it. The message clears when the field next holds a valid value. The stats and Progression fields follow this rule. Move slots check their numbers when *Apply* is pressed, and making them follow this rule belongs to 29.4 ([#2965](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2965)).

**Profile picture.** The reference field, the *Choose profile bitmap…* and *Choose profile tile…* actions, and a preview that is always in one of these states:

| State | Shown |
| --- | --- |
| Empty | *No profile picture yet. Choose a bitmap or tile, or type a project reference.* |
| Loading | *Loading the preview…* |
| Shown | The picture, and its size in pixels |
| Missing file | *Not found in the project: `<path>`.* The reference is kept; the author decides whether to fix it |
| Unreadable | *Preview unavailable:* followed by the reader's reason, for a file that exists but is not a picture the preview can decode |

Cancelling a picker changes nothing. Choosing replaces only the profile reference.

### Character Appearance in detail (story 29.3, [#2964](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2964))

The Appearance section is two panes: a **stance list** that names every animation slot, and the **selected stance's detail** with its preview and controls. The author no longer scans a grid of eight file fields per group to find one stance.

**Stance list.** Groups appear in this order, and every entry is reachable by Tab and Arrow keys:

| Group | Entries | Shown for |
| --- | --- | --- |
| Walk | South, North, East, West, North-west, North-east, South-west, South-east (stored order S, N, E, W, NW, NE, SW, SE) | Characters and items, when the file version stores movement animations |
| Idle | The same eight directions | Characters and items, when the file version stores idle animations |
| Battle | Attack, Defend, Special Move, Die, Rest (stored FIGHT, DEFEND, SPECIAL MOVE, DIE, REST) | Characters only; an item never shows battle stances |
| Custom | One entry per stored custom stance, in stored order | Characters and items, when the file version stores custom stances |

Each entry shows its plain name and its assigned file, or *Not assigned*. The selected entry is marked by `aria-selected` and a visible marker, not by colour alone. Choosing an entry is view state: it changes no field, dirties nothing and survives switching sections because the panel stays mounted. A character opens Appearance on **Walk South**; if that slot is absent or unsupported, the first supported entry is selected.

**Selected detail.** The detail shows the selected stance's group, so its directions stay independently editable, and marks the selected stance inside it:

- every assignment in that group — eight walk fields together, eight idle together, the battle fields together, or one row per custom stance — each with its own file field. Focusing an assignment makes that stance selected;
- the selected stance's *Choose…* action and faithful animation preview, decoded by the same editor-model paths as before and drawn with the origin crosshair at bottom centre;
- **Play/Pause**, **Previous frame** and **Next frame**, with *Frame n of m*. Playback and the selected frame are view state only; they never edit or dirty the document. A stale or changed file stops playback and returns to frame one.

The other groups stay hidden until the list selects an entry in them. This keeps the directional assignments of the chosen group visible together, which the existing sprite work continues to rely on, while the list and the selected preview remove the need to scan every group at once.

The detail explains what the preview is doing in each state:

| State | Shown |
| --- | --- |
| Empty | *No animation assigned yet.* Nothing is decoded |
| Loading | *Loading the preview…* |
| Shown | The frame, its size, the source type (animation `.anm`, animated GIF, tile, tile bitmap or picture) and *Frame n of m* |
| Missing file | *Not found in the project: `<path>`.* The assignment is kept so the author can fix it |
| Unreadable | *Preview unavailable:* followed by the decoder's reason for a file that exists but is not an animation the preview can decode |

A custom stance's detail also carries **Rename** and **Delete**. Renaming commits on blur or Enter and never reorders the stance. Deleting removes only that pair; Undo restores the same name and file at the same slot position. Creating appends one empty custom stance at the end. None of these actions normalises neighbouring stances.

**Assignment wizard.** Walk keeps its filename-template wizard. Opening it shows the template field and a table of all eight affected assignments — direction, current file and the file that will replace it — before anything is written. *Apply* assigns the eight files in S, N, E, W, NW, NE, SW, SE order through the ordinary edit command; *Cancel* writes nothing and leaves every original assignment. A template needs exactly one `*`; the preview says so instead of applying a partial set. Idle assignment is not invented: the wizard remains the walk-direction contract from T-52.

**Movement timing.** The existing fields keep their editor contract: *Speed (seconds per step)* and *Idle delay (seconds)*. They are one sprite-wide pair, not per stance, and remain beside the stance context so a change is made where its effect is visible. Files below the supported version show that they do not store timing rather than an editable zero.

**Collision and activation.** The two polygons stay distinct: collision stops movement, activation marks the interaction area. Coordinates are whole pixels from the sprite origin at bottom centre. Drawing a point, dragging it and editing the numeric table all change the same sprite-wide pair through the same edit command, so the drawing and the table can never disagree. Points can be added at the origin, moved within the drawing, or removed while at least three remain. The small rectangle, large rectangle and isometric diamond presets, and *Import both bases* from another character or item, remain available.

**Items and enemies.** An item has walk, idle and custom stances and the same timing and geometry, and never character battle stances. The reusable presentation also accepts an enemy-shaped contract: standard battle stances (Rest, Attack, Defend, Special, Die) plus custom stances, and no walk, idle, timing or polygons. Until 29.8 delivers the real `.ene` document provider, that enemy shape is proved by an authored contract fixture and is labelled fixture-only; the editor does not present an enemy document it cannot open.

**Commands.** Every selection, preview, assignment, wizard and geometry control is a registered command, so it also appears in the command palette and can carry a shortcut:

| Command ID | What it does |
| --- | --- |
| `sprite.selectStance` | Selects the focused stance and shows its detail; changes only the view |
| `sprite.playPreview` / `sprite.pausePreview` | Starts or stops preview playback; changes only the view |
| `sprite.previousFrame` / `sprite.nextFrame` | Moves the preview one frame; changes only the view |
| `sprite.openAssignmentWizard` | Opens the walk assignment wizard with its affected-assignment table |
| `sprite.applyAssignmentWizard` | Assigns all eight walk files shown in the table |
| `sprite.cancelAssignmentWizard` | Closes the wizard without writing anything |
| `sprite.createCustomStance` | Appends an empty custom stance with the typed name |
| `sprite.renameCustomStance` | Renames the selected custom stance |
| `sprite.deleteCustomStance` | Deletes the selected custom stance |
| `sprite.useSmallShape` / `sprite.useLargeShape` / `sprite.useDiamondShape` | Replaces the selected polygon with that default shape |
| `sprite.addShapePoint` / `sprite.removeShapePoint` | Adds a point at the origin, or removes the chosen point |
| `sprite.selectCollisionBase` / `sprite.selectActivationBase` | Chooses which polygon the drawing and table edit |
| `sprite.importShapeBases` | Copies the collision and activation pair from another sprite |

**Accessibility and layout.** The stance list is a listbox with one selected entry and roving Tab focus; Enter or Space selects. The detail's controls follow in DOM order: file field, Choose, preview, playback, then stance actions. Numeric fields have visible or screen-reader labels, and every geometry change can be made from the keyboard through the point table and the preset buttons. In a wide pane the list is a fixed-width column beside the detail; below 720px it becomes a wrapping group above the detail, with no whole-editor horizontal scrolling. Light, dark and forced-colours modes keep the selected marker and focus ring visible.

**Out of scope for 29.3.** Character moves and equipment (29.4, [#2965](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2965)); item behaviour (29.7); the real enemy editor and its persistence (29.8); converting controls outside Appearance (#3748). No new animation engine, collision policy, runtime data or file field is added.

### Item sections (until 29.7)

An item opens with the identity header and its sprite graphics. There is one section, so there is no navigation strip. 29.7 adds sections for the four independent item capabilities. A section appears because of real data or an explicit author choice, never because of the item's name, and changing which sections are shown never rewrites or clears fields.

### Emphasis rules for 29.7 and 29.8

These say which section a definition opens on and what its Overview leads with. They are binding on the stories that build those editors.

| Definition | Opens on | Overview leads with |
| --- | --- | --- |
| Party character | Overview | Name, portrait, starting stats |
| Board NPC (item used as a board sprite) | Appearance | Look and board behaviour (multitask and activation programs) |
| Equipment | Overview | Slots and stat bonuses while equipped |
| Usable item | Overview | Use contexts (menu, battle, board) and their effects |
| Battle enemy | Overview | Combat stats, tactics and rewards |

An item can be several of these at once (equipable *and* usable). Every capability it has stays discoverable and combinable; the emphasis only chooses the first view.

## Behaviour

- **One document.** Every section edits the same open document, with the host's one Save, Undo and dirty state. Switching sections never dirties the file, never applies a pending field, and never changes document identity.
- **Panels stay mounted.** Hidden panels keep their state: typed but not yet committed text, the selected move slot, the selected polygon and the sprite preview. A field commits when it loses focus, exactly as before, so a typed value is committed before the panel hides.
- **A shown section starts at its top.** The editor's scroll position belongs to the section that was left. If the new section's top would be above the visible area, the editor scrolls up to it; otherwise nothing moves.
- **The active section is view state.** It belongs to this open editor, not to the game file. It is not saved in the `.tem` or `.itm`. Reopening the editor starts on the definition's default section.
- **Document-level notices are never hidden.** A conflict or a save failure shows in the identity header in every section. The resolving controls stay where they are today, inside Appearance; the header notice offers the *Show Appearance* command to go there.
- **Read-only and conflict states** keep their existing behaviour: fields are disabled inside every section, and the navigation stays usable so the author can still look around.

## Navigation and commands

Each section has a registered command, so it is reachable from the command palette and any shortcut, and the navigation buttons call those commands (ADR 0038). For a character:

| Command ID | Label | What it does |
| --- | --- | --- |
| `character.showOverview` | Show Character Overview | Shows the character's name, profile picture and starting stats. Changes only what is shown; nothing in the file changes. |
| `character.showAppearance` | Show Character Appearance | Shows the character's sprite graphics: stances, timing and collision bases. Changes only what is shown. |
| `character.showMoves` | Show Character Moves | Shows the special-move category and move slots. Changes only what is shown. |
| `character.showEquipment` | Show Character Equipment | Shows the accessory and body equipment slots. Changes only what is shown. |
| `character.showProgression` | Show Character Progression | Shows how the character levels up: experience, growth per level and the level-up program. Changes only what is shown. |
| `character.showAdvanced` | Show Character Advanced Settings | Shows the script variables bound to the character's stats. Changes only what is shown. |

Keyboard: the navigation is a WAI-ARIA tab list with one tab stop. Left/Up and Right/Down move to the previous or next section and show it, wrapping at the ends; Home and End go to the first and last. Tab moves from the selected section into its panel. The selected section is marked by `aria-selected`, by a gold marker and by bold text, not by colour alone. Keyboard focus uses the shared focus ring, separate from the selected marker. No single-letter shortcuts are bound, because they would fire while typing in a field.

## Layout

- **Wide** (the editor's own width is at least 720px): the navigation is a vertical list at the left, about 11rem wide; the panel fills the rest and scrolls vertically.
- **Narrow** (below 720px, for example a 640px VS Code side group): the navigation becomes a single wrapping row above the panel. No whole-editor horizontal scrolling.
- The width test is a container query on the editor itself, not the window, so a narrow split group in a wide window gets the narrow layout.
- At 1280×720, opening a character shows the identity header, the navigation, the name and the first starting stats without scrolling.
- Styles use the existing `--tkr-*` semantic roles only. Light, dark and host high-contrast/forced-colours modes keep a visible selected marker and focus ring.

## Out of scope for 29.1

Item behaviour fields (29.7), the enemy editor (29.8), comparison views (29.4; the level-curve preview is delivered by 29.5), linked-file visits (#2609), and converting the editors' remaining own-action buttons to commands (#3748). No new file format, Database view, or second Save, Undo or launch system.

## Sources

[docs/editor-features.md](../editor-features.md) T-50 to T-56; [docs/spec/formats/character.md](../spec/formats/character.md#layout); [docs/spec/formats/item.md](../spec/formats/item.md#board-items-vs-inventory-items); [docs/spec/formats/enemy.md](../spec/formats/enemy.md#layout); [editor-design-language.md](editor-design-language.md); [editor-style-delivery.md](editor-style-delivery.md); ADR 0022, ADR 0031 and ADR 0038; Epic 29's [plan](../../_bmad-output/initiative-rpgtoolkit-reawakened/epic-character-authoring/story-establish-the-character-workspace-and-visual-direction-plan.md).
