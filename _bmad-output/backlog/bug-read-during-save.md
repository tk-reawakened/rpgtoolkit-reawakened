---
id: 160
type: bug
title: "Read a project file correctly while a save replaces it"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5337"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5337"
refined: false
hitl: false
risk: low
severity: P2
---

# Read a project file correctly while a save replaces it

Proof: `packages/host-web/test/filesystem.test.ts`.

## Acceptance

- [ ] A read that meets a save returns the saved contents.
- [ ] A file that exists is never reported as missing because of a save.
- [ ] A missing file is still reported at once.
