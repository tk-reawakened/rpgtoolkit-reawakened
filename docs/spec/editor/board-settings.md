# Board settings, images and atmosphere (Reawakened editor contract)

A board's **settings** are the stored values that describe the place rather than one object on it: its size and
coordinate layout, start and directional connections, background image, colour and music, ambient tint, encounters,
entry program, background threads, constants, layer titles and save behaviour
(`docs/spec/formats/board.md#threads-constants-and-settings`, fields 57–75).

This page is the narrow editor contract for editing them. It fixes what the **Board settings** action shows, how the
canvas stays visible and previews a change, the image rules, the values each control accepts, the version gate, and the
commands. It adds no format, runtime or storage behaviour.

## Action and canvas

**Board settings** is a registered command (`board.showSettings`). It reveals the shelf and opens the settings group for
the focused board. It is not a modal, a separate document, a tab or a page: the board canvas stays mounted, visible and
at the same viewport, selection and tool. Selecting an object returns the shelf to that object's inspector without
closing the board or dropping text a setting still holds.

The board is the only document the shelf edits. Text a setting still holds belongs to the board view it was typed in; a delayed
picker result that arrives after its board closed or lost focus is refused with a sentence and changes nothing.

A changed appearance field previews on the canvas **while it is typed**, before it goes on the board. The preview is a
picture of the same board with the typed background image, image type, background colour, music and ambient values
substituted, leaving out a value the board cannot store, composed by the one board
compositor (`docs/spec/formats/board.md#tile-shading`). It changes no document byte, creates no history entry,
and is replaced by the stored values when the text goes on the board or is discarded. Every other setting previews nothing: it
takes effect when the board next loads in the game.

## Groups

The controls are grouped by the task, in this order. Stored fields are unchanged by the grouping.

| Group | Contents |
|---|---|
| **Board** | Size and stored grid, coordinate layout (read-only; the conversion actions stay in their own reviewed commands), layer count and **layer titles** |
| **Appearance** | **Background image** with Choose, New and Open; **image type**; **background colour**; **background music**; **ambient** red, green and blue |
| **Start and connections** | Player start (column, row, layer and the canvas pick), the four directional links N/S/E/W, and **Set as initial board** |
| **Programs and data** | **Enter program**, **background threads** (with Open for each), and **board constants** |
| **Encounters and rules** | Battle background, battle skill, random battles allowed and saving disabled |

**Lights and shading** is not part of this page. It is the separate board section that owns painted shading, lights and
the reviewed conversion to shading (`docs/spec/formats/board.md#lights`); the Appearance group names it and previews
through the same compositor. This contract neither moves nor duplicates it.

**Enter program and background threads stay distinct.** The entry program runs every time the board is entered; each
background thread is a stored program (or inline code) started when the board becomes active. They are separate stored
fields (`docs/spec/formats/board.md#threads-constants-and-settings`, fields 58 and 67) and separate controls.

## Background image

The background image is one reference in `Bitmap/` drawn behind layer 1 (`docs/spec/formats/board.md#threads-constants-and-settings`,
fields 63–64). Its placement is fixed by the format: the image's top-left is the board's top-left `(0, 0)` in board
pixels, and its own width and height decide its extent. It is not a placed image (`fields 50–56`) and has no per-board
position, layer or transparent colour.

The reference must name an **image**: `.png`, `.bmp`, `.gif`, `.jpg`, `.jpeg` or `.tbm`. A `.tbm` is a **tile bitmap**,
which the engine composes into a picture (`docs/spec/formats/images.md`), so it is a valid background; any other project
file (`.brd`, `.prg`, `.mp3` and so on) is refused as the wrong file kind. An empty reference means **no background** and is valid. A non-empty reference
whose file the project does not hold is refused as missing when the host can check the folder; a host that cannot check
reports the reference as unverified rather than claiming it exists.

**Image type** is the stored whole number 0, 1 or 2: 0 normal, 1 parallax, 2 stretch (`docs/spec/formats/board.md`,
field 64, which follows field 54). The legacy editor wrote only 0; the Reawakened editor offers all three stored meanings
and stores the chosen one as entered. The type is kept only while a file name is present; clearing the name means the
image is not created, so the type control is disabled with the empty reference.

**Choose** uses the existing asset picker for `Bitmap/` with the picture extensions above; a cancel changes nothing.
**New** appears only when the host's `ReferenceCreation` says it can make a bitmap, runs the host's own New command, and
attaches only the successfully created file through the settings edit. A file created before a failed attach is named
and kept. **Open** uses the board reference row's own visitor to show the image in its editor tab and return to the same
board view. The image's own editor edits the shared file; this page stores the reference.

## Values and refusals

A setting goes on the board when its field is left (a choice at once), as one undo step. There is no Apply (story 35.4;
[One rule for edits and saves](../../editor-features.md)). A value stays in its field, with the reason and **Discard
unapplied text** beside it, and changes nothing when any of the following holds. The field is marked invalid, a save
refuses while it stands, and the other settings still go in. A stored value nobody changed is never refused. Of a colour or the start, only the boxes typed in are held; the others follow the board. A start that is off the board shows an empty column and row.

| Refusal | Rule |
|---|---|
| Wrong background image kind | A non-empty reference does not end in `.png`, `.bmp`, `.gif`, `.jpg`, `.jpeg` or `.tbm` |
| Missing background image | A non-empty reference names no file in `Bitmap/`, when the host can list it |
| Unsupported image type | The image type is not the whole number 0, 1 or 2 |
| Ambient out of range | An ambient channel is not a whole number from −255 to 255 (`docs/spec/formats/board.md#tile-shading`) |
| Background colour out of range | A colour channel is not a whole number from 0 to 255 |
| Not a whole number | A whole-number field (image type, battle skill, battle enable, saving flag) is not an integer |
| Start outside the board | Start column, row and layer do not name a cell and layer of this board |
| Closed board | The board is read-only, or its view has closed |

Ambient is an additive whole-board tint, not a light and not painted shading. It is applied to every drawn tile pixel
with the board's shading and the game's global ambient as the format states; the preview shows it on the board canvas.
The three channels are edited together and stored together.

The player start is stored in board pixels but entered as one-based column, row and layer, and the canvas pick writes
the cell's centre (T-29). Directional links keep their stored board-or-program reference; the row labels a program link
as such and opens it as a program. A settings edit is one undo step and is not saved until the board is saved.

## Version gate

The vector layout is minor 4 and later; minor 2 and 3 boards use the pre-vector layout, which this editor upgrades
through the reviewed legacy upgrade rather than editing in place (`docs/spec/formats/board.md#older-versions`,
T-31). Settings editing is therefore available only when the opened board's minor is **4 or later**. On an older board
every settings control is disabled, the group explains that the board must be upgraded first, and the upgrade action is
offered. A future minor (5 and up) loads as the vector layout and keeps the same settings controls; the file is saved at
the minor it was opened at.

The gate is one function, `boardSettingsEditable(minor)`, used by the view and its tests. It is not re-derived per field.

## Commands and help

Every action is a registered command (ADR 0038) and every button only dispatches one:

| Command | Does |
|---|---|
| `board.showSettings` | Reveals the shelf and opens **Board settings** for the focused board |
| `board.settings.chooseBackground` | Opens the picture picker for this board's background image; cancel changes nothing |
| `board.settings.createBackground` | Creates a bitmap through the host's New command and attaches that file |
| `board.settings.openBackground` | Opens the stored background image in its own editor tab, returning to this board |
| `board.settings.discard` | Puts back the board's values in every setting whose text is not on the board; changes nothing |

The existing player-start, link, reference and initial-board commands are unchanged. Help text first says what the
action does for someone writing a game, then states the units, ranges, storage and whether anything waits.

## Out of scope

A second settings surface, a modal board-properties page, a new file format or field, lighting and shading controls
(their own section), coordinate or legacy upgrades (T-30/T-31), image conversion, resizing the board, and editing the
background image's pixels from this page.
