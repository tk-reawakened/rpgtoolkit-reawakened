---
id: 194
type: bug
title: "Desktop: a large Windows file ID is never remembered, and an unfocused window's menu goes stale"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5263"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5263"
refined: false
hitl: false
risk: low
severity: P2
---

# Desktop: a large Windows file ID is never remembered, and an unfocused window's menu goes stale

The flaky desktop About proof turned out to be two product defects. Proof: `packages/host-desktop/test/recent-projects.test.ts`, `tools/desktop/editor-menu.spec.ts`, `tools/desktop/editor-security.spec.ts`.

## Acceptance

- [ ] A folder whose file ID does not fit a Number gets an exact identity, and identities recorded before are unchanged.
- [ ] The menu shows its window's latest publication while the window has no focus.
- [ ] The About proof checks the opened project's own ID is in the recent list.
