---
id: 189
type: bug
title: "Restore dependency graph boundaries for curation host and tests"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4563"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Restore dependency graph boundaries for curation host and tests

## Evidence and acceptance

CI run 47527321613 checks job 145696767297, lines 918–922: host-web test → core; host-vscode custom-editor.ts → core; editor-ui panel test → native-data. Remove forbidden edges through existing layers/test helpers; do not weaken graph rules.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4563
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473, CI run 47527321613. Epic #1359 has reached GitHub's native sub-issue limit.
