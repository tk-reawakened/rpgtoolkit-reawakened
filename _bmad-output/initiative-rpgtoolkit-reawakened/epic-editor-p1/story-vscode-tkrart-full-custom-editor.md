---
id: 32
type: story
title: "VS Code .tkrart as a full custom editor so failed checkpoints refuse every save"
parent: epic-editor-p1
covers: [CAP-16]
after: [22]
assignee: ""
tracker_id: "#3742"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3742"
refined: false
hitl: true
risk: high
---

# VS Code .tkrart as a full custom editor so failed checkpoints refuse every save

Found while fixing CI on #3737 (run 46535122955). VS Code's `onWillSaveTextDocument` cannot refuse a save: a rejected `waitUntil` is logged and the file is written anyway, and a participant that fails more than three times is ignored. So only the artwork editor's own Save button can refuse a `.tkrart` save when its saved-revision checkpoint or link check fails. Ctrl+S, Save All and auto save can only warn.

The proposal is an extension-owned `CustomDocument` whose `saveCustomDocument` runs those checks and fails the save. This needs an owner decision first, because ADR 0022 D2 makes the host's text document the authority for native YAML documents and rejects a second editable copy. Full problem statement and acceptance: #3742.

## Acceptance

- With checkpoint writes refused, or a dependency path through a symbolic link, Ctrl+S, Save All and auto save leave the file unchanged, keep the editor dirty, and say the save was cancelled.
- Undo/redo, backup/restore after reload, conflict handling and history restore still work.
- `TKR_VSCODE_NATIVE_ARTWORK_SOURCE_PROOF` and `TKR_VSCODE_NATIVE_ARTWORK_CHECKPOINT_REFUSAL_PROOF` run in CI.
- ADR 0022 and `docs/spec` describe the new behaviour.
