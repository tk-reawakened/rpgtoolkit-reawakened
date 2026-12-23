---
id: 158
type: bug
title: "Never leave Game settings on a missing file without saying so"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5206"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5206"
refined: false
hitl: false
risk: low
severity: P2
---

# Never leave Game settings on a missing file without saying so

Proof: `tools/browser/tests/editor-game-file-gone.spec.ts`, `packages/editor-model/test/navigation.test.ts`, `packages/editor-ui/test/enemy-authoring-view.test.ts`.

## Acceptance

- [ ] While the game file is open, Files refuses to rename or delete it and says why.
- [ ] When the game file is gone, Game settings says that it could not be opened.
- [ ] A file that is still opening is not renamed or deleted.
- [ ] Add to game encounters says when the game could not be opened.
