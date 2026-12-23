---
id: 156
type: bug
title: "Creating the demo project in the browser walks every path from the root"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5328"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5328"
refined: false
hitl: false
risk: medium
severity: P2
---

# Creating the demo project in the browser walks every path from the root

Proof: `packages/host-web/test/filesystem.test.ts`.

## Acceptance

- [ ] The browser storage layer does not walk from the root for a folder it has already reached.
- [ ] A folder that another program removes or makes again is seen as it is now.
- [ ] The pull request gives the look-up count before and after.
