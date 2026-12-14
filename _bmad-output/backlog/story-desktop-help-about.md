---
id: 117
type: story
title: "Desktop editor: expose Help > About safely"
parent: epic-editor-foundation
covers: ["CAP-15", "CAP-18", "T-09"]
after: [116]
assignee: ""
tracker_id: "#5116"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5116"
refined: false
hitl: false
risk: medium
---

# Desktop editor: expose Help > About safely

## Description

Expose the existing About dialog from the desktop Help menu and macOS About item while keeping external-link handling within the desktop security boundary.

## Acceptance Criteria

Verify: The desktop renderer registers `help.about` and the native Help menu and macOS About item open the same dialog; build information shows the app version or packaged commit, or `Development build` when neither is available; the licence, notices, Codicons and CC BY 4.0 links open only through an exact-URL allow-list or in-app copies; arbitrary external URLs remain denied; renderer registration/open and rejected-link tests pass; and the existing desktop security specs remain green.

## Boundaries

- Must not weaken the window-open or navigation guards.
- Must not allow arbitrary URLs through the desktop system browser bridge or reuse project-file `openExternal` for web links.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-foundation/epic-editor-foundation.md, Outcome and Done when
- requirement — docs/editor-features.md, T-09 Onboarding & help
- design — docs/design/editor-design-language.md, Where things live
- command contract — docs/adr/0038-every-editor-action-is-a-registered-command.md
- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5116

## Notes

- Risk: Medium — an overly broad link bridge could weaken the desktop security boundary.
- Decision: 2026-12-14 — deliver #5116 after #5115 as the agreed task order; there is no technical dependency on notifications.
