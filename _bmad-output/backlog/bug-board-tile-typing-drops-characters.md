---
id: 121
tracker_id: "#5201"
remote: https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5201
tracker_status: review
type: bug
title: "Board tile editor drops characters during keyboard typing"
parent: none
covers: []
after: []
assignee: ""
refined: false
hitl: false
risk: medium
severity: P2
---

# Board tile editor drops characters during keyboard typing

## Description

When an author types a tile reference into the board cell editor, characters disappear from the field before the author can finish the reference. The complete typed value should remain in the field and be applied to the selected cell when the author confirms it.

## Reproduction

1. Open a board in the browser editor, switch to Tiles mode, select the first cell, and focus its tile-reference field.
2. Type `village.tst1` with real keyboard input (`page.keyboard.type`, not `fill`).
3. In the unfixed #5191 authoring flow, the browser field loses characters during real typing (the clean reproduction received `vlg.t` instead of `village.tst1`). Confirming with Enter should apply the complete reference to the selected cell.

## Root Cause and Attribution

`board.paintTile` called `put()` with a default argument from the render-captured `draft`. During real keyboard entry, the input event updates the live field before the next render, but the immediately dispatched command can still read the previous render's draft. The document then publishes that stale tile value, and the tile-sync effect writes it back into the field. The fix reads the live input value into `draftRef` before dispatch and uses that ref as the command's default.

The original full browser acceptance passes on clean base `a99d9c608cd3` (1/1), and an isolated keyboard-only repro passes there. Applying the full #5191 change set at `b2367fcf7ec0` without the board fix reproduces the failure in the full authoring journey: expected `village.tst1`, received `vlg.t` at the field-value assertion. Attribution is to the integrated #5191 authoring flow; the failure is not a stale assertion or a general failure of the isolated baseline board path.

## Acceptance Criteria

1. **A complete typed tile reference is preserved and applied**
   **Given** an editable board cell selected in Tiles mode
   **When** the author types `village.tst1` into the field one keystroke at a time and confirms with Enter
   **Then** the field and selected cell show `village.tst1`, and saving/reopening the board retains that reference.
2. **The regression is covered**
   **Given** the board editor browser tests
   **When** the keyboard-entry reproduction is exercised
   **Then** a test fails with the current character loss and passes once corrected, while retaining per-keystroke input rather than replacing it with `fill`.
3. **Or: no change is needed, with proof**
   **Given** the reproduction
   **When** it is run on the current code
   **Then** the expected behavior already holds or the report is mistaken, with the evidence recorded in Notes; this supersedes criteria 1 and 2.

## References

- parent — none

## Notes

- Evidence: Clean base `a99d9c608cd3`, original full acceptance: 1 passed (20.8s).
- Evidence: Isolated keyboard-only field/value repro on base `a99d9c608cd3`: 1 passed (7.8s).
- Evidence: Full #5191 working-tree change set at `b2367fcf7ec0`, with the board fix excluded: 1 failed (10.9s); field assertion expected `village.tst1`, received `vlg.t`.
- Evidence: Failure mechanism is stale render-captured `draft` in `put()`; the input's live value must be synchronized before the registered `board.paintTile` command runs. The fix does so and preserves the `page.keyboard.type` regression assertion.
