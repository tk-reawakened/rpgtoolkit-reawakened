# Board interactions and exits (Reawakened editor contract)

A board's **interaction** is a stored program region (`docs/spec/formats/board.md#programs-triggers`, field 26) or a placed object's activation/multitask override. The inspector edits that placement on that board; the program file it names is a shared definition with its own editor tab.

This page defines the one common action the inspector may show as structured fields: a **board exit** written as an inline `send(...)` call. Everything else stays source.

## Interaction inspector order

The inspector presents a placement in this order. Stored fields are unchanged by the grouping.

| Section | Contents |
|---|---|
| **Name** | The placement's honest derived label. For a placed object this section also holds the shared item definition and its Open. |
| **When** | Step on or key press, repeat while inside, stop movement, repeat distance in pixels. A placed object's flags keep only the bits its record stores. |
| **Then** | The program file with Open, or the inline RPGCode source. A recognised exit adds its fields here. A placed object keeps its activation program and its multitask program as separate rows in this section. |
| **Only if** | Conditional variable/value, Run once, and for a placed object the load-time visibility condition. |
| **Placement** | Layer, activation polygon points, and the placed object's position. |

No name, description, route or template is stored or invented. A placement without a name keeps its honest derived label.

## Recognised exit form

The inspector recognises a board exit only when the **inline** program source is exactly one statement, alone on its line:

```
#? send ( "destination.brd" , integer , integer ( , integer )? ) ? ;
```

- A leading `#` is the Toolkit 2 leftover that the program format ignores (`docs/spec/formats/rpgcode-program.md#text-form`); it is preserved.
- The command name is matched without regard to case (`send` or `Send`), as RPGCode names are.
- The destination is a double-quoted string. The editor does not invent single quotes or escapes.
- The two position values are integers; the layer is optional and means layer 1 when absent (`docs/spec/engine/rpgcode-functions.md`, `send`).
- Optional spaces and tabs may separate tokens. An optional `;` and trailing spaces may follow.
- A trailing comment, a second statement, a continuation, a block, or any other command makes the source **opaque**. The inspector keeps it exactly as written and offers its text/source editor; it is never converted to sentences.

Only an inline source is recognised. A program **file** may contain the same call, but the board stores only its name; the inspector shows that file with **Open**, never fields it cannot verify.

## Units and validity

The target position follows the destination board's own coordinate mode, as `send` does (`docs/spec/engine/movement-and-collision.md#reawakened-send-board`, established in #1246):

- Destination `coordType` has bit 4 set ("Use pixel coordinates") → `x` and `y` are board pixels: `0 ≤ x < width` and `0 ≤ y < height` from `docs/spec/formats/board.md#board-pixel-dimensions`.
- Otherwise → one-based tile coordinates: `1 ≤ x ≤ sizeX` and `1 ≤ y ≤ sizeY`.
- The layer is one-based and must be between 1 and the destination's layer count.

The inspector refuses with a sentence, and changes nothing, when:

| Refusal | When |
|---|---|
| Missing destination | The destination string is empty. |
| Wrong target kind | The destination does not end in `.brd`. A `.prg` is a program link, not a board exit. |
| Not a whole number | `x`, `y` or the layer is not an integer. |
| Outside the board | The point is outside the destination's pixel or tile bounds. |
| Outside the layers | The layer is below 1 or above the destination's layer count. |
| Unrecognized source | The text is not the single `send(...)` statement above. |

A destination that cannot be opened or read is reported in a sentence and no fields are changed; the editor does not guess its size.

## Editing

Changing a structured field rewrites only that argument in the inline text. The leading `#`, the spacing between tokens, the quote characters, an omitted layer, a trailing `;` and every other character stay as they were. When a layer is added to a source that omitted it, the call gains `, layer` before `)`. Clearing the layer field removes the argument and its introducing comma.

The fields appear only in a host that can read the destination board (`describeBoard`); a host that cannot read it leaves the recognised call editable as source instead of offering fields it cannot check. Leaving a changed field reads the destination again and validates the point and layer against that board's own coordinate mode and shape. A refused value stays in its field with the reason, and nothing is written.

Each field left with a change writes one undoable `set-board-fields` edit on the originating board. When only the call's text changed, its precondition is the captured `programs` array; a change to any other field of the same record uses the board revision, so a board or slot that changed while the text was being typed refuses either way. Its history label names the interaction. Nothing is written to the destination board.

## Pick arrival

**Pick arrival** opens the destination board in its own tab (the #2609 visit contract) and asks for one point on it. The board canvas is in pick mode: a click selects the arrival and changes no document. The current destination layer is offered beside the picked point and can be changed there. Picking is offered only while no field of the inspector holds text the board cannot store or has refused. The picked arrival is a proposal beside the fields, which keep the stored values until it is applied. A picked point is validated by the rules above before it can be applied.

- **Apply picked arrival** writes the originating interaction only, through the one undoable edit above. The destination board's player-start marker, links, entry program and every other field are untouched; no reverse link is created.
- **Cancel picked arrival** discards the picked arrival. Closing the pick or pressing Escape changes nothing.
- The pick task captures the origin's document path, slot index, stored source text and revision. A focus or selection change, a closed or deleted origin, or a project switch during picking makes the result refuse with a reason rather than write to another board.
- Cancelling, closing the destination tab or losing the pick changes nothing. The exact numeric fields remain available without picking, so the task is reachable with a keyboard and a screen reader.

## Out of scope

Directional N/S/E/W board links and their destinations are the board's connections (T-27, story 30.6), not interactions. Enter programs, background threads and board constants keep their own fields. A general visual event builder, route inference, automatic reverse links and a second action language are not part of this contract.

## Sources

[docs/spec/formats/board.md](../formats/board.md#programs-triggers); [docs/spec/formats/rpgcode-program.md](../formats/rpgcode-program.md#text-form); [docs/spec/engine/rpgcode-functions.md](../engine/rpgcode-functions.md); [docs/spec/engine/movement-and-collision.md](../engine/movement-and-collision.md#reawakened-send-board); [docs/spec/engine/movement-and-collision.md](../engine/movement-and-collision.md#moving-between-boards); [docs/design/board-authoring.md](../../design/board-authoring.md#interactions); [ADR 0022](../../adr/0022-shared-editor-authoring-contracts.md); [ADR 0038](../../adr/0038-every-editor-action-is-a-registered-command.md); [ADR 0049](../../adr/0049-browser-editor-is-the-go-live-host.md); Epic 30 story 30.5, [#2982](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2982).
