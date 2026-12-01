---
title: "Apply board overlay preferences in both editors"
type: fix
ticket: 21
status: built
baseline_revision: 931135a4d6eeb942bdf6aa2fec8fc4f0bbd7bf4d
risk: low
---

## Intent

Make live board guides respect the existing user preferences in the browser and VS Code. Changing visibility or a colour should help the creator read the board without changing the game.

## Acceptance

- Changing user preferences with the same board already open updates point labels and the colours of untyped vectors, programs, items and the player start cross.
- Typed vectors keep their distinct colours. Existing visibility and selection cues keep working.
- Preferences do not change saved board bytes or add a document edit to undo.

## Verification

Use the shared browser and VS Code board-object journey, checking pixels from the actual canvas before and after changing preferences. The preference catalogue and extension manifest must agree.

Both focused real-host proofs checked live canvas pixels, clean document state and unchanged saved board bytes. The browser proof originally failed with a successful settings write and unchanged canvas; sharing the project preference model fixed that regression (#3771).
