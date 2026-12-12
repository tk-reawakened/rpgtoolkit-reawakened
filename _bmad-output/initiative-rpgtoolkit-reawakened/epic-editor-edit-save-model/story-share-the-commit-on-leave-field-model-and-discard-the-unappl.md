---
id: 1
type: story
title: "Share the commit-on-leave field model and Discard the unapplied text"
parent: epic-editor-edit-save-model
covers: [E35-R2]
after: []
hitl: false
risk: medium
tracker_id: "#5013"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5013"
---

# Share the commit-on-leave field model and Discard the unapplied text

## Description

Extract the Game settings field model into one shared editor-ui helper: typing marked in the input capture phase, commit on change, settle typed text before explicit save, autosave, guard and package checks, and hold an invalid value. Add one shared Discard the unapplied text control beside an invalid field, and move Game settings onto both (audit A11).

## Acceptance Criteria

Verify: Game settings unit and browser tests still pass on the shared helper. An invalid Game settings value shows Discard the unapplied text, which restores the document's value. A helper unit test proves a commit happens on change and not mid-typing in a real-browser event order.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-edit-save-model/epic-editor-edit-save-model.md
- packages/editor-ui/src/game-settings-form.tsx
- packages/editor-ui/src/battle-data-form.tsx
