---
id: 129
type: bug
title: "Board settings canvas proof times out on a busy CI machine"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5276"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5276"
refined: false
hitl: false
risk: low
severity: P3
---

# Board settings canvas proof times out on a busy CI machine

Test infrastructure only. The editor's picture was right; the check was too slow to finish.

## Acceptance

- [ ] Work the canvas fingerprint out in the page (`tools/browser/tests/editor-board-settings.spec.ts`). Proof: the value is unchanged, one check takes milliseconds, and the test still fails when the reopened board has no background image.
