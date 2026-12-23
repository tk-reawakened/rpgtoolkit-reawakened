---
id: 185
type: bug
title: "Returning from a visit in VS Code looks twice, says why, and can be forgotten"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5354"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5354"
refined: false
hitl: false
risk: low
severity: P3
---

# Returning from a visit in VS Code looks twice, says why, and can be forgotten

Proof: `tools/editor-vscode-test/test/navigation-vscode.test.ts`, `packages/editor-ui/test/board-properties-view.test.ts`.

## Acceptance

- [ ] An origin missing from one listing is looked for once more.
- [ ] Forget return drops a visit whose origin never opens.
- [ ] A file that opened in another editor is reported as that.
- [ ] The Return button can be pressed again after a refusal.
