---
id: 154
type: bug
title: "The scene editor wipes its own saved message"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5320"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5320"
refined: false
hitl: false
risk: low
severity: P3
---

# The scene editor wipes its own saved message

Proof: `packages/host-web/test/terrain-scene-status.test.ts`, and `tools/browser/tests/editor-artwork.spec.ts` ("browser managed scene builds…").

## Acceptance

- [ ] "Scene saved and board built." stays after the asset read that the save starts.
- [ ] A new asset problem is still shown.
