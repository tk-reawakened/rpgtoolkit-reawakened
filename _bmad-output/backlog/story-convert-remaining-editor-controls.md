---
id: 124
type: story
title: "Convert the remaining editor-ui controls to declared commands (ADR 0038 allow-list)"
parent: epic-editor-foundation
covers: ["CAP-15", "CAP-18"]
after: []
assignee: ""
tracker_id: "#3748"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3748"
refined: false
hitl: false
risk: medium
---

# Convert the remaining editor-ui controls to declared commands (ADR 0038 allow-list)

Move the remaining allow-listed editor actions to the registry under ADR 0038. At a24408ec7, `tools/editor-ui-toolchain/command-check-allowlist.json` lists nine controls in `visual-event-pane.tsx`. Check the live exception list and the VS Code command handoff in #5011 before starting. Keep selection separate from command dispatch.

## Acceptance

The command check passes without exceptions, the empty allow-list is removed and the DOM adapter is retired. Exercise the affected commands through their controls and the palette.
