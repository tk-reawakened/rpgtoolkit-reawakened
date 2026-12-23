---
id: 139
type: bug
title: "Board object form gives untrue reasons and vague errors"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5292"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5292"
refined: false
hitl: false
risk: low
severity: P2
---

# Board object form gives untrue reasons and vague errors

## Acceptance

- [ ] For an object in a locked group, Apply, Remove and Move say to unlock the group. Proof: `packages/editor-ui/test/board-objects-view.test.ts`.
- [ ] A refused point says what is wrong, and the message goes when the point is corrected.
- [ ] Program regions behave the same.
- [ ] Discard and Undo show the stored number in a field that still has focus.
