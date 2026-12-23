---
id: 133
type: bug
title: "Character move references: long names, focus and draft recovery"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5264"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5264"
refined: false
hitl: false
risk: low
severity: P2
---

# Character move references: long names, focus and draft recovery

Follow-up of story 37.6 (#5240).

## Acceptance

- [ ] A long move file name can be read in full at a narrow width, whether its slot is selected or not.
- [ ] The asset picker takes the keyboard when it opens and keeps Tab and Shift+Tab inside.
- [ ] Return puts the keyboard back on the Open control that was used.
- [ ] While a different file is typed, the applied file that Open follows is named; the typed text is kept and not applied.
- [ ] An invalid value in a move slot that is not shown can be reached with one command.
- [ ] Move, unlock and level-up messages use at most three words plus the value they name.
- Proof: `tools/browser/tests/editor-web-host.spec.ts` (#5264, 800 px wide), `character-authoring-view.test.ts` and `shell.test.ts`.
