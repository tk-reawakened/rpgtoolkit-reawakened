---
id: 33
type: bug
title: "VS Code save hook says the save was cancelled but the file is saved"
parent: epic-editor-p1
covers: [CAP-16]
after: [22]
assignee: ""
tracker_id: "#3743"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3743"
refined: true
hitl: false
risk: medium
severity: P2
---

# VS Code save hook says the save was cancelled but the file is saved

Found on #3737 at `4bf4132` (CI run 46535122955). Commit `c346c71` made the `onWillSaveTextDocument` handler rethrow and say "The save was cancelled". VS Code cannot veto a save from a participant, so the file was saved anyway, and repeated failures make VS Code ignore the hook for the rest of the session. This breaks ADR 0022's native-text exception. Fixed by `225ed09` on `claude/tender-goldberg-ie6brk`; refusing every save route is #3742.

## Acceptance

- The `.prg` native-save-failure step of the VS Code Web acceptance proof passes with the honest "VS Code may still save" message, and the hook never rejects.
- "The save was cancelled" appears only when the artwork editor's Save button skipped the write, as the artwork checkpoint refusal proof shows.
