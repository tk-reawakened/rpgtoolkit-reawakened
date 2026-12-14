---
id: 116
type: story
title: "Editor shell: add a status-bar notifications bell"
parent: epic-editor-foundation
covers: ["CAP-15", "CAP-18", "T-02"]
after: []
assignee: ""
tracker_id: "#5115"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5115"
refined: false
hitl: false
risk: medium
---

# Editor shell: add a status-bar notifications bell

## Description

Add a keyboard-reachable status-bar bell that surfaces unread warnings and errors from the session message log without replacing the Output tab.

## Acceptance Criteria

Verify: The bell at the right of the status bar counts unread warnings and errors since it was last opened, but not info messages; clicking it and running `View: Show notifications` open the recent warning/error popover; its `Open Output` and `Clear` actions are registered commands; keyboard use, Escape close and focus return work; counting and clearing are unit-tested; and errors remain visible in the footer while the Output tab remains available.

## Boundaries

- Must not replace the Output tab's full session message log or suppress errors from the footer.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-foundation/epic-editor-foundation.md, Outcome and Done when
- requirement — docs/editor-features.md, T-02 Docked side panels and Reawakened rules for the editor frame
- design — docs/design/editor-design-language.md, Where things live
- command contract — docs/adr/0038-every-editor-action-is-a-registered-command.md
- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5115

## Notes

- Waits on: #5104 (Task 2; tracked by PR #5105). The GitHub blocked-by relationship is the build gate.
- Risk: Medium — a missed warning or error can leave a creator unaware of a problem.
- Open question: Does `Clear` clear only notifications or also the Output message log? The task names the command but does not define its scope.
