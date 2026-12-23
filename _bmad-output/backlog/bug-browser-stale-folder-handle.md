---
id: 173
type: bug
title: "Replace a browser folder handle that stops working"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5339"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5339"
refined: false
hitl: false
risk: low
severity: P3
---

# Replace a browser folder handle that stops working

Proof: `packages/host-web/test/filesystem.test.ts`.

## Acceptance

- [ ] Listing or making a folder works again when a kept folder handle fails for any reason but a refused permission.
- [ ] A history folder replaced by a file is an error, not an empty History.
- [ ] A person checks in Chrome that a picked folder still works after another program removes and remakes one of its folders.
