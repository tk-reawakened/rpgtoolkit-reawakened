---
id: 59
type: bug
title: "Package and setup preflight overlook unapplied game settings"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#3629"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3629"
refined: true
hitl: false
risk: medium
severity: P1
---

# Package and setup preflight overlook unapplied game settings

PR #3535 checks saved documents before making a package or setup, but the Game Settings form can hold a changed title that the model and VS Code dirty flag do not yet see.

## Acceptance

- Refuse preflight on a held Game Settings edit and leave the staged field and saved input intact.
- Let authors continue after discarding the draft or applying and saving it. A refusal does not write a package or setup.
- Keep ordinary Save and Save As operating on applied settings only. Cancelling Revert keeps the staged text; confirmed Revert clears it.

## Superseded (2026-12-10)

The Game settings form no longer holds staged text: a field commits when it is left, and a save or package settles any text still being typed into the document first (owner direction during the 2026-12 UX review; [editor features §2](../../docs/editor-features.md#2-main-file-game-settings-editor-t-10--t-14)). Only a value the file cannot store is still held, and package preflight refuses it with "a game setting has an error". The shell test `package preflight withholds review for a settings title the file cannot store and resumes after revert` proves this. The acceptance line "keep ordinary Save and Save As operating on applied settings only" no longer applies. Close #3629 once this change merges.
