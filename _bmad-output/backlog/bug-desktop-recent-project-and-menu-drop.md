---
id: 194
type: bug
title: "Desktop: the About proof's failures come from a lost recent project and dropped menu clicks"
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

# Desktop: the About proof's failures come from a lost recent project and dropped menu clicks

The flaky desktop About proof hid product defects: a large NTFS file ID was never remembered (inferred from the code, not reproduced on Windows); a window that published its menu while unfocused was not repainted; and the command bar's one rebuild while a project opens replaced the About command, so a click from the menu published just before was dropped. Proof: `packages/host-desktop/test/recent-projects.test.ts`, `packages/editor-ui/test/shell.test.ts`, `tools/desktop/editor-menu.spec.ts`, `tools/desktop/editor-security.spec.ts`.

## Acceptance

- [ ] A folder whose file ID does not fit a Number gets an exact identity, and identities recorded before are unchanged.
- [ ] The menu shows its window's latest publication while the window has no focus.
- [ ] A click published before the command bar rebuilt its registry still runs a command forwarded from another registry, and a replaced command is still refused.
- [ ] The About proof checks the opened project's own ID is in the recent list.
