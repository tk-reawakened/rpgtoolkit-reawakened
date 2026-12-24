---
type: epic
title: "Editor UX cleanup: one edit and save model"
parent: initiative-rpgtoolkit-reawakened
covers: ["CAP-15", "CAP-16", "CAP-18"]
after: []
assignee: ""
risk: medium
status: done
tracker_id: "#5012"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5012"
---

# Editor UX cleanup: one edit and save model

## Description

Every editor edits and saves the same way, and every global action has one name. An edit goes into the open document as one undo step: a choice at once, typed text when its field is left. Only Save, Save All or autosave writes a file. A separate Apply exists only for a change that is previewed or reviewed first. A value the file cannot store stays in its field, with the reason beside it and one shared **Discard the unapplied text** control, and saving refuses while it stands. Game settings already works this way (2026-12-10); this epic brings every other editor and the global actions into line.

The owner asked for this on 2026-12-10, after Game settings lost its Apply/Cancel step: "our global actions should be clear and consistent." The findings are A1–A15 in the [UX review audit](../../../docs/design/editor-ux-review-2026-12.md#audit-edits-saves-and-global-actions-2026-12-10).

## Outcome

A creator moving between editors never meets a second way to commit or save. The signal: no ordinary form field in any editor has an Apply or Discard-draft button, and each global action has one label everywhere it appears (header, menu, palette, help).

## Requirements

- E35-R1 (CAP-18): one name per global action. Save, Save All, Revert to Saved and Close Tab are used in the header, menus, command palette and help. "Save" is kept for writing the document's file only (audit A7–A10, A12; A6 wording).
- E35-R2 (CAP-15, CAP-18): one shared way to commit a field on leaving it, settle typed text before a save, and hold an invalid value with **Discard the unapplied text**. Game settings is its first user (audit A11).
- E35-R3 (CAP-15, CAP-16): the board object inspector, board properties, artwork source properties, native clip fields and sprite movement timing commit per field, with no Apply or Discard-draft step (audit A1–A5).
- E35-R4 (CAP-18): Ctrl/Cmd+Z in a field with no typed draft runs document Undo; while it holds typed text, the browser's text undo runs (audit A13).
- E35-R5 (CAP-16, CAP-18): tileset curation's own undo and each view's own saved/unsaved status line are either brought into the shared model or justified in the docs (audit A14, A15).

## Done when

1. In the browser editor, no ordinary form field in any editor shows an Apply, Set or Discard-draft button. Previewed or reviewed proposals keep theirs, and the docs list them.
2. Each global action has one label in the header, menus, command palette and Help, as recorded in docs/editor-features.md.
3. In every form editor, leaving a field makes one undo step, Save writes it, and a value the file cannot store blocks Save and offers **Discard the unapplied text**.
4. Ctrl/Cmd+Z after leaving a field undoes the last document change in every form editor.
5. The editor-web browser suite passes with the converted flows.

## Boundaries

The editor's edit, commit and save behaviour, and the names of global actions, in `editor-ui`, `editor-model` and the browser host. This epic does not change document formats, the save engine (ADR 0030) or conflict handling. It does not touch previewed proposals (tile effects, crop, lighting conversion, walk wizard, script workflow, curation preview) beyond their button words. Layout and visual changes stay with the rest of the UX review plan.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/spec-rpgtoolkit-reawakened/spec-rpgtoolkit-reawakened.md, CAP-15, CAP-16, CAP-18
- source — docs/design/editor-ux-review-2026-12.md, "Audit: edits, saves and global actions (2026-12-10)" and owner decisions 12–14
- rule — docs/editor-features.md, "One rule for edits and saves" (under Focused editor actions)
- contract — docs/adr/0022-shared-editor-authoring-contracts.md, D16 (typing in a form field is an edit)
- pattern — packages/editor-ui/src/game-settings-form.tsx: commit on change, typing marked in the input capture phase, settle before a save, refusal while an invalid value stands
- help — docs/help/saving.md (creator wording)
- constraint — ADR 0038: every action is a registered command

## Notes

- Decision: log the audit findings as one epic of stories for overnight agents (owner, 2026-12-10).
- Assumption: owner decisions 12 (status lines), 13 (Ctrl+Z in fields) and 14 (action names) are built as proposed in the review. Each PR states that it applies a proposed decision, so the owner can change it in review.
- Waits on: the Game settings change and the edit/save rule (branch `claude/vibrant-wilson-a83e33`, commits 0d2fcf3f2, 412de6438 and 35e0c9ab3) reaching `main`. Every story builds on that pattern.
- Decision: no closing end-to-end story. Each story updates the browser specs for the flow it changes, and Done when 5 runs the whole editor-web suite (2026-12-10).
