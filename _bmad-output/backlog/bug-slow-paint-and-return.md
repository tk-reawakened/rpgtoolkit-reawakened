---
id: 188
type: bug
title: "Paints on a slow host, overlapping returns and very low windows behave"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5367"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5367"
refined: false
hitl: false
risk: low
severity: P3
---

# Paints on a slow host, overlapping returns and very low windows behave

Proof: `packages/editor-ui/test/board-view.test.ts`, `tools/editor-vscode-test/test/navigation-browser.test.ts`, `tools/browser/tests/editor-workbench-chrome.spec.ts`.

## Acceptance

- [ ] No paint is skipped while an earlier one is unanswered.
- [ ] A refusal keeps its own reason.
- [ ] Return uses the control of the visit it returns from.
- [ ] A divider never tells a least size above its greatest.
