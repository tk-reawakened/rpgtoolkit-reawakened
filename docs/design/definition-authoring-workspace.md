# Definition authoring workspace

Story 29.1 ([#2962](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2962)) in Epic 29 ([#2968](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2968)). This page is the implementable contract for how a shared definition (a character, a board NPC, a piece of equipment, a usable item or an enemy) is laid out when it is open in an editor tab. It consumes the shared design language ([editor-design-language.md](editor-design-language.md)) and its delivered styles ([editor-style-delivery.md](editor-style-delivery.md)). It adds no palette, document store, Save system or file format.

It also resolves the first-view problem in [#2959](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2959): opening a character used to show every sprite stance and file path before its name and starting stats.

## What exists today (inventory, 2026-12-10)

| Example | Document | What can be edited now | Missing, and who owns it |
| --- | --- | --- | --- |
| Party character | `.tem` | Everything in T-50 to T-54: name, starting stats, profile picture, script-variable bindings, special-move category and 200 move slots, equipment slots, level progression, plus T-52 sprite graphics | The readable move list with unlock summaries and the equipment groups are delivered by 29.4; the bounded level preview by 29.5 ([character-progression-preview.md](character-progression-preview.md)). Level-up program and special-move visits open their documents and return to the same section (29.6, #2609). |
| Board NPC | `.itm` used as a board sprite | T-52 sprite graphics, identity and board behaviour: the multitask and activation programs (29.7) | Board placement and its local overrides remain 12.11 (#1721); the return visit is proved by 29.6 (#2967) |
| Equipment | `.itm` | T-52 graphics, seven equipment slots, accessory name, HP/DP/FP/SMP bonuses, equip and remove programs, shared battle animation and character eligibility (29.7) | Real equip behaviour is observed by 29.6 (#2967) |
| Usable item | `.itm` | T-52 graphics, identity, prices, key-item flag, and independent menu/battle uses with signed HP/SMP and programs (29.7) | Real use in a game is observed by 29.6 (#2967) |
| Battle enemy | `.ene` | Identity, combat stats, special moves with weaknesses and strengths, tactics, rewards, and the battle/custom stance subset of T-52 graphics (29.8) | Visiting the enemy from a real encounter and loading it through the battle provider is observed by 29.6 (#2967); text (minor 0) enemies open read-only because there is no same-version text writer |

Characters, items and enemies now all validate section navigation with real fields. The enemy's emphasis rule is implemented by 29.8 (#1734).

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

**Items and enemies.** An item has walk, idle and custom stances and the same timing and geometry, and never character battle stances. An enemy has only its documented subset: standard battle stances in stored order (Rest, Attack, Defend, Special, Die) plus custom stances. It never gains walk, idle, movement timing or collision polygons, because the enemy format stores none of them.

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

### Character Moves in detail (story 29.4, [#2965](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2965))

The Moves section shows which special moves this character can use and how each one unlocks, without turning the stored 201 slots (the editor uses 1–200) into 200 empty forms. It keeps the stored category name and the stored enable flag exactly as they are stored.

**Header.** The special-move category text, unchanged. *Character has special moves* remains the stored flag, with option 0 meaning yes and 1 meaning none. An empty or short list never stands in for the flag: when the flag says none, the section says so beside the list, and the configured slots below it are kept rather than hidden or cleared.

**Configured-move list.** Only slots whose move file is not empty are listed, in stored slot order. Each row shows its slot number, the stored file reference and its unlock summary. Rows are never renumbered or compacted: removing slot 12 leaves slot 13 as slot 13. An empty list shows one sentence explaining that no move is configured and how to add one. Choosing a row is view state: it selects that slot for editing, dirties nothing and survives leaving the section because the panel stays mounted. A *Special-move slot (1–200)* selector reaches every stored slot, including empty ones that can be used to add a move.

**Unlock summary.** Every row, and the selected slot, states the documented **any-condition** rule in words rather than presenting an AND rule: *any one unlocks* — current experience at least the minimum experience; current level at least the minimum level; or the named variable equals the required value. The summary carries the stored values:

- Minimum experience and minimum level are always evaluated. A minimum of 0 (or any value the character already meets) is satisfied and is labelled *always met*; it is not a way to turn that rule off.
- The variable rule is shown only when its variable name is non-empty. An empty required value means the variable must be empty. Values that both read as finite numbers compare as numbers; otherwise they compare as text ([special moves](../spec/engine/progression-and-levels.md#special-moves)).
- A required variable value typed without a variable name is called out as not configured, so it cannot look like an active rule.
- An empty move file is not a configured move, whatever the other fields hold. The engine and `battlecharacterdata` omit it.

The summary is derived from the stored fields and never invents an enabled flag for an individual move.

**Selected slot.** The detail shows the selected slot's number, the five stored fields and the *Choose special-move file…* action. Numbers accept whole 32-bit values; text cannot contain NUL. A value that cannot be stored is marked invalid beside its field (`aria-invalid`, a message linked with `aria-describedby`), with **Discard unapplied text** to put the stored value back, and nothing is submitted, so other accepted edits are kept. The reference is checked against the project: an existing file reads *Found: `<path>`*, and a missing one *Missing file: `<path>`* with the reference kept. Open follows the file the character holds; while a different file is typed, *Opens the current file: `<file>`* names it. When a slot that is not on screen holds a value that cannot be stored, *Fix move slot N* above the section shows that slot and focuses the field.

**Edit, replace and remove.** Each field goes into the character when it is left, as one undo step; there is no Apply ([one rule for edits and saves](../editor-features.md#focused-editor-actions)). Adding a move sets its file, and replacing a move changes its file while the unlock fields keep their stored values unless the author also edits them. *Remove special-move slot N* clears only the move file in one edit command, which makes the slot unconfigured while leaving its stored unlock fields for Undo and later reuse; unsaved text for that slot is discarded. One Undo restores the file. A slot that is not edited writes back unchanged.

**Commands.** Removing and choosing the move file are registered commands, so they also appear in the palette:

| Command ID | What it does |
| --- | --- |
| `character.removeMove` | Clears the selected slot's move file only. |
| `character.chooseMoveFile` | Opens the project's special-move picker for the selected slot; cancelling changes nothing. |
| `character.showMoveProblem` | Shows the slot whose value stops a save and focuses the field. |

Choosing a slot in the list or the selector is view state and is not a command.

**Accessibility and layout.** The list is a group of rows with `aria-pressed` on the selected row and visible text, not colour alone. The slot selector, the list and the five fields are reachable by Tab. In a wide pane the list is a column beside the detail; below 720px it sits above the detail. Light, dark and forced-colours modes keep the selected row and focus ring visible.

**Out of scope.** Linked-file visits (#2609), a learned-move inventory, new condition language, and a new move editor (the reusable move remains 13.10's editor and 29.6 visits it).

### Character Equipment in detail (story 29.4, [#2965](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2965))

The Equipment section organizes the two stored equipment settings without implying inventory. A sentence above the controls says what they mean: these fields say which equipment positions this character allows and which custom accessory positions items may name. They do not give the character any item, show what is worn, or change its stats.

**Body slots.** Six labelled switches — Head, Neck, Left hand, Right hand, Body, Legs — in stored slot order 1–6. Ticked means the character may wear armour in that position; unticked means it may not. Each switch keeps its stored byte: 1 or 0. Stored slot 0 is padding and is not shown.

**Accessory positions.** Ten numbered name fields, stored slots 1–10. A non-empty name labels a custom accessory position that an item can name, for example *Ring*. An empty name means that slot is unused. The fields keep any stored name, including duplicates; the editor adds no uniqueness, length or item rules of its own.

**Summary.** Below the controls, one status line summarizes the stored settings in words, for example *Wearable body slots: Head, Body. Named accessory positions: Accessory 1 (Ring).* With nothing enabled or named it says so. The summary is derived from the stored fields, never from a list of items.

**Edits and files.** Each switch and name is one edit command through the document's existing history. A name commits when its field loses focus, like the other character text fields. Undo restores the previous byte or name, Save and reopen keep them, and unrelated character data and residue bytes are untouched. Read-only and conflict states disable the controls under the existing document rules.

**Accessibility and layout.** The two settings are separate labelled groups. Every switch and name has a visible label, keyboard operation, and a visible focus ring in light, dark and forced-colours modes. The groups stack in every width; nothing requires horizontal scrolling.

### Item sections (story 29.7, [#1722](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1722))

An item (`.itm`) is one document with five sections: **Overview**, **Appearance**, **Equipment**, **Board** and **Uses**. The four capability flags — equipable, menu-usable, board-usable and battle-usable — are independent stored bytes ([item layout](../spec/formats/item.md#layout)). An item can be several at once, and no capability is inferred from its name, description or another field. Turning one capability on never turns another off and never rewrites a field.

| Section | Contents (feature ID) | Why it is here |
| --- | --- | --- |
| **Overview** (usual default) | Name/handle, description, buy and sell prices, key-item flag, and the four capability switches with a one-line summary of the roles they currently enable (T-55) | Naming, pricing and deciding what the item can do is the common first task |
| **Appearance** | The shared sprite graphics editor: walk and idle directions, custom stances, movement timing, collision and activation bases (T-52); items never show character battle stances | Large and visual; kept whole, as for a character |
| **Equipment** | The seven editor equipment slots, accessory name, HP/DP/FP/SMP bonuses, Equip and Remove programs, the shared battle animation, and character eligibility (T-55) | Everything about wearing the item, when it is equipment |
| **Board** | The multitask program and the activation program (T-55) | Everything about an item or NPC standing on a board |
| **Uses** | Menu-use and battle-use groups, each with signed HP and SMP changes and its own program (T-55) | Both ways an item is used, kept independent |

**Default section.** Equipment and usable items open on Overview. A board NPC — an item with board-usable on and equipable, menu-usable and battle-usable all off — opens on **Appearance**, so its look and its everyday interaction controls are first. The choice is made once from the stored flags when the editor opens; toggling a capability later never moves the current section.

**Capability switches.** Each switch is a registered command and changes only its stored flag. The fields a capability owns stay stored, undoable and visible while it is off; its section stays in the navigation and shows those values disabled with the note *Equipable is off · Enable in Overview · Values kept* (with the matching capability name). Re-enabling the capability therefore restores the same values and the same presentation. Nothing is cleared, migrated or normalised, and an inactive capability never buries an NPC's Appearance and Board sections beneath inventory pricing.

**Prices and key item.** Buy and sell prices are whole numbers. The key-item flag is a menu and plugin flag; the editor does not describe it as an engine rule, because [the format](../spec/formats/item.md#layout) attaches none.

**Equipment.** The seven editor slots are head, neck, left hand, right hand, body, legs and accessory; stored slot 0 is reserved and is not shown. The accessory name is the slot name the item fits. HP, DP, FP and SMP bonuses are added while the item is equipped; a negative value subtracts. Character eligibility is either every character or a list of up to 50 handles. Choosing *only listed characters* while the list holds no name is refused with a message, because no character could ever wear it; the refusal changes nothing. Eligibility constrains equipment only. The battle animation control edits the format's one shared animation field (field 18, shared with "animation when held"); it reads and writes the same stored value as the item's T-52 presentation and never creates a second value.

**Board.** The multitask program runs continuously while the item is placed on a board. The activation program runs when the player activates the item on the board — talking to an NPC or interacting with the board object. Activation is interaction, **not** automatic inventory pickup, and the section says so. A board placement adds position and may override the multitask and activation programs; those overrides belong to the placement ([12.11, #1721](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1721)). Opening the shared definition from a placement edits this one definition and leaves that placement's position and local programs untouched.

**Uses.** Menu use and battle use are independent groups. Each has signed HP and SMP changes and its own program. A positive value restores and a negative value reduces. Menu use applies its effect to the user; the documented menu-use action does not apply character eligibility to its party target. Battle use applies its effect to the target chosen by the battle provider. Turning menu-usable or battle-usable off keeps both effects and the program stored.

**Version gates.** Below item minor 3, prices and the equipment-bonus, menu-use and battle-use values are stored as 16-bit integers; minor 3 and later store 32-bit values. An edit outside the current version's range is refused with the version and the range instead of upgrading the file to store it. Text, flags, slots and eligibility are present in every accepted version.

**Reference actions.** Each program and the battle animation can be typed, chosen through the host's asset picker (`.prg` for programs, `.anm` and `.gif` for the animation), or opened through the host's open provider when it can open that path. Cancelling a picker changes nothing; a picker or open failure leaves the reference and shows its message. A host without a picker or open provider keeps typed entry and says what it cannot do.

A host that can make a document of a reference's kind also offers *New…* on those rows (issue #4972). It makes the file with the same New command the project tree uses, so naming, existing-path checks and writing are the host's normal ones; the reference row then stores the new file's reference. The action is offered only for kinds the host says it can create, a cancelled or refused creation keeps the row as it was and shows a refusal's message, and a host that cannot create keeps the picker and typed entry alone.

**Commands.** The section commands and the capability switches are registered, so the palette can reach them from anywhere in the item editor; controls dispatch the same commands:

| Command ID | What it does |
| --- | --- |
| `item.showOverview` | Shows the item's name, description, prices, key-item flag and capability summary. Changes only what is shown. |
| `item.showAppearance` | Shows the item's sprite graphics, timing and collision bases. Changes only what is shown. |
| `item.showEquipment` | Shows the equipment slots, bonuses, programs, shared battle animation and character eligibility. Changes only what is shown. |
| `item.showBoard` | Shows the multitask and activation programs. Changes only what is shown. |
| `item.showUses` | Shows the menu-use and battle-use effects and programs. Changes only what is shown. |
| `item.toggleEquipable` | Turns the Equipable capability on or off. Changes only its stored flag; every equipment field keeps its value. |
| `item.toggleMenuUsable` | Turns the Menu-usable capability on or off. Changes only its stored flag. |
| `item.toggleBoardUsable` | Turns the Board-usable capability on or off. Changes only its stored flag. |
| `item.toggleBattleUsable` | Turns the Battle-usable capability on or off. Changes only its stored flag. |
| `item.setEligibilityListed` | Switches eligibility between every character and only the listed ones. Changes the eligibility flag only; listed names stay stored. |

Typing into a field stays an edit, not an action, following [ADR 0038](../adr/0038-every-editor-action-is-a-registered-command.md) decision 1; it commits through the same document command as the character fields.

**Out of scope for 29.7.** Enemy authoring (29.8), the cross-host acceptance proof (29.6), board placement and its local overrides (12.11), a new item type, inferred NPC classification, and upgrading an older file to a newer minor. No format, runtime or golden changes are made.

### Enemy sections (story 29.8, [#1734](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1734))

An enemy (`.ene`) is one document with five sections: **Overview**, **Appearance**, **Moves**, **Tactics** and **Rewards**. Only the binary 2.1 form is editable. The Toolkit 2 text enemy (minor 0) opens read-only, because there is no same-version text writer; the editor never upgrades a file to make an edit fit ([enemy layout](../spec/formats/enemy.md#layout)).

| Section | Controls | Why it is a section |
| --- | --- | --- |
| **Overview** (default) | Name; health (HP), special-move power (SMP), fighting power (FP) and defence (DP); the two separate critical chances; a one-line summary of escape, AI and rewards | Identity and the primary combat settings are the first thing an author checks |
| **Appearance** | The shared sprite editor: the five battle stances in stored order (Rest, Attack, Defend, Special Move, Die) and every custom stance | Visual, and kept whole as for a character |
| **Moves** | Three stored lists: special moves the enemy can use, special moves it is weak to, and special moves it resists | Reference-heavy; each row is one stored slot |
| **Tactics** | Whether the player may run, the run-away program, the four built-in AI levels with their behaviour, the custom-AI flag and the AI program | Every rule that decides what the enemy does in a turn |
| **Rewards** | Experience, gold and the defeat program | What the player gets, and what runs, after the fight |

**Combat fields.** HP, SMP, FP and DP are stored as signed 32-bit numbers. The two critical chances are stored separately, as the format's one-in-N values: one is a critical hit **on** this enemy, the other a critical hit **by** this enemy. Each field keeps its own value; the editor does not combine or infer them.

**Moves.** Every stored list row is shown, including empty rows. Typing replaces that row in place; *Add row* appends one empty row; *Remove* deletes the row you last focused, and later rows move down one slot. Choose and Open act on the focused row and use the project's special-move (`.spc`) files. The strengths list is required even though the original editor's screenshots omit it: the format stores it and unedited rows are preserved exactly.

**Tactics.** The four built-in levels are the format's documented behaviour: low (random target, half physical and half special), medium (special moves until SMP runs out), high (weakest target, half physical and half special) and very high (weakest target, special moves first). The custom-AI flag makes the battle run the AI program instead; the stored AI level is kept. The can-run flag and the run-away program are separate: the flag says whether the player may run, and the program runs when the player does.

**Rewards.** Experience and gold are signed 32-bit numbers. The defeat program runs when the enemy is defeated. The editor does not add a rule the engine does not have.

**Add enemy to game.** The command opens the owning main game file (`.gam`), whose random-encounter pool lists this enemy with a skill level. It opens the real file; it does not keep a second encounter list.

**Version gate.** Binary minor 1 is written back exactly. Text minor 0 has no same-version writer and is read-only; the section says so, and fields are disabled. Trailing residue after the known fields is preserved on a binary save.

**Commands.** Every section and user-triggered action is a registered command:

| Command ID | What it does |
| --- | --- |
| `enemy.showOverview` / `enemy.showAppearance` / `enemy.showMoves` / `enemy.showTactics` / `enemy.showRewards` | Shows that section. Changes only what is shown. |
| `enemy.setAiLevelLow` / `Medium` / `High` / `VeryHigh` | Chooses one documented built-in AI level. Changes only the stored level. |
| `enemy.toggleCustomAi` | Turns the custom AI program on or off. Keeps the level and the program reference. |
| `enemy.toggleCanRun` | Turns the player's ability to run on or off. Keeps the run-away program. |
| `enemy.chooseAiProgram` / `enemy.chooseDefeatProgram` / `enemy.chooseRunAwayProgram` | Chooses the focused program reference. A cancelled picker changes nothing. |
| `enemy.chooseSpecialMoves` / `enemy.chooseWeaknesses` / `enemy.chooseStrengths` | Chooses the special-move file for the focused row of that list. |
| `enemy.addSpecialMoves` / `enemy.addWeaknesses` / `enemy.addStrengths` | Appends one empty row to that stored list. |
| `enemy.removeSpecialMoves` / `enemy.removeWeaknesses` / `enemy.removeStrengths` | Removes the focused row of that list; later rows move down one slot. |
| `enemy.openReference` | Opens the reference in the focused field or list row, through the host's source visit so the way back is kept. |
| `enemy.addToGame` | Opens the owning main file's encounter pool. |

Typing a field is an edit, not an action, following [ADR 0038](../adr/0038-every-editor-action-is-a-registered-command.md) decision 1.

**Out of scope for 29.8.** The cross-host proof and a real encounter/battle observation (29.6, [#2967](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2967)); a Toolkit 2 text writer; changing any runtime rule to fit the form. No format, runtime or golden changes are made.

### Emphasis rules for 29.7 and 29.8

These say which section a definition opens on and what its Overview leads with. They are binding on the stories that build those editors.

| Definition | Opens on | Overview leads with |
| --- | --- | --- |
| Party character | Overview | Name, portrait, starting stats |
| Board NPC (item used as a board sprite) | Appearance | Name, prices, key-item flag and the capabilities it has; board behaviour is the Board section |
| Equipment | Overview | Name, prices, key-item flag and the capabilities it has; slots and stat bonuses are the Equipment section |
| Usable item | Overview | Name, prices, key-item flag and the capabilities it has; menu and battle effects are the Uses section |
| Battle enemy | Overview | Combat stats, tactics and rewards |

An item can be several of these at once (equipable *and* usable). Every capability it has stays discoverable and combinable; the emphasis only chooses the first view. For an item, Overview introduces what it is and what it can do; each capability section holds that capability's detail, and a board NPC is the one item family whose look and everyday interaction controls come first.

## Behaviour

- **One document.** Every section edits the same open document, with the host's one Save, Undo and dirty state. Switching sections never dirties the file, never applies a pending field, and never changes document identity.
- **Panels stay mounted.** Hidden panels keep their state: typed but not yet committed text, the selected move slot, the selected polygon and the sprite preview. A field commits when it loses focus, exactly as before, so a typed value is committed before the panel hides.
- **A shown section starts at its top.** The editor's scroll position belongs to the section that was left. If the new section's top would be above the visible area, the editor scrolls up to it; otherwise nothing moves.
- **The active section is view state.** It belongs to this open editor, not to the game file. It is not saved in the `.tem`, `.itm` or `.ene`. Reopening the editor starts on the definition's default section.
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

Item behaviour fields (29.7), the enemy editor (29.8), linked-file visits (#2609), and converting the editors' remaining own-action buttons to commands (#3748). The character's move list with unlock summaries and its equipment groups are delivered by 29.4; the level-curve preview by 29.5. No new file format, Database view, or second Save, Undo or launch system.

## Board-origin linked definitions (story 30.4, [#2980](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2980))

A board's inspector edits one placement on one board. Its references name the shared file they point at, and **Open** shows that file in its own editor tab through the #2609 visit contract (`visit`/`returnFromVisit` and the originating view key); the board view stays mounted and is re-shown on return.

- **Type and name.** Every supported reference row shows its role and the file's display name before the Open action: Program, Item definition, Tile bitmap, Board or Board thread program. A directional board link may name a board or a program; the row labels it by its extension. Empty and wrong-kind references are named as such and Open is unavailable; an inline RPGCode placement has no file to open.
- **Placement versus definition.** Controls that change this placement are grouped under **Placement on this board** (activation and multitask program overrides, position, layer, trigger, conditions). The shared file reference sits under **Shared definition**. A board sprite's item field accepts `.itm` only: `.tem` and `.ene` are opened from the Characters and Enemies editors, and the board never converts a placement into one.
- **Choose and create.** **Choose…** uses the existing picker and changes nothing on cancel. **New…** appears only when the host's `ReferenceCreation` says it can make that kind of file (the browser host currently makes programs and animations); it runs the host's own New command, then attaches the returned reference to the placement with one `set-board-fields` edit whose history label names the attachment and whose precondition keeps the captured slot. Cancel or a host refusal attaches nothing. A file made before a refused attach is reported and left in the project; there is no invented atomic multi-file rollback. New is unavailable while a field of the placement holds text the board cannot store.
- **Stale origins.** Creation captures the document, view, mode, slot and stored record before the host dialog. If the view closed, the selection moved, the record or board revision changed, or another board gained focus, the attach is refused with a reason rather than applied to whatever is focused now.
- **Return.** Returning restores the same board tab, object mode, selected slot, tool and viewport, and does not create a second editable model. Opening the same definition again focuses its existing tab; a deliberate split shares the one workspace document.

The model side is one resolver, `boardReferenceDescriptor(kind, reference)`, plus `boardReferenceEdit(...)` in `packages/editor-model/src/board-references.ts`; the commands are registered in the board inspector and board properties scopes. This is browser-first and host-neutral (ADR 0049); the VS Code host consumes the same components in Phase 2.

## Game settings use the same layout (owner direction, 2026-12-10)

The game settings editor (`.gam`) uses the anatomy of this workspace: a vertical section list (**Project**, **Startup**, **Fighting**, **Graphics**, **Plugins**) with one section shown at a time. Each section is a registered command, and the arrow keys, Home and End move between sections as they do here. It is not a definition workspace: it has no header pill, no Appearance section and no inspector preview. Its fields commit like a character's fields, with no Apply/Cancel step ([editor features §2](../editor-features.md#2-main-file-game-settings-editor-t-10--t-14); [UX review](editor-ux-review-2026-12.md)).

## Board settings in the shared workspace (story 30.6, [#2983](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2983))

A board's settings are edited in the same shelf, with the board canvas still mounted and visible. The **Board settings** action selects the board context; selecting an object returns the shelf to that object's inspector without closing the board or dropping text a setting still holds. The five groups are **Board**, **Appearance**, **Start and connections**, **Programs and data**, and **Encounters and rules**; every stored setting appears once, and the entry program and the background threads remain separate controls.

The background image is an image in `Bitmap/` (`.png`, `.bmp`, `.gif`, `.jpg`, `.jpeg` or a `.tbm` the engine composes), drawn from the board's top-left at `(0, 0)`, with the stored image type 0 normal, 1 parallax or 2 stretch. Choose, New and Open reuse the shared asset picker, the host's permitted reference-creation kinds and the #2609 visit contract. Another project file is refused as the wrong kind. The appearance previews on the canvas through the board compositor while it is typed. Leaving a field puts its value on the board as one undoable edit, and Save persists it.

Settings editing is available on minor-4 and later boards. A minor-2/3 board disables the controls and offers its reviewed legacy upgrade instead. The normative contract is [board settings, images and atmosphere](../spec/editor/board-settings.md).

## Sources

[docs/editor-features.md](../editor-features.md) T-50 to T-56; [docs/spec/formats/character.md](../spec/formats/character.md#layout); [docs/spec/formats/item.md](../spec/formats/item.md#board-items-vs-inventory-items); [docs/spec/formats/enemy.md](../spec/formats/enemy.md#layout); [editor-design-language.md](editor-design-language.md); [editor-style-delivery.md](editor-style-delivery.md); ADR 0022, ADR 0031 and ADR 0038; Epic 29's [plan](../../_bmad-output/initiative-rpgtoolkit-reawakened/epic-character-authoring/story-establish-the-character-workspace-and-visual-direction-plan.md).
