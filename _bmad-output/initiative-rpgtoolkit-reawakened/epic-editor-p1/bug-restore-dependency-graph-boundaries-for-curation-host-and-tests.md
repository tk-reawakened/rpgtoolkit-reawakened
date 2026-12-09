---
id: 189
type: bug
title: "Restore dependency graph boundaries for curation host and tests"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4563"
tracker_status: done
status: done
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

## Verification

Already fixed on `origin/main` at `190f605d2`, carried in PR #4473.

- `node tools/deps/graph.mjs` -> `no dependency violations found (1523 modules, 7642 dependencies cruised)`, exit 0. The former host-web -> core, host-vscode -> core and editor-ui-panel -> native-data edges are routed through the existing layers/test helpers rather than weakening the graph rules.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `origin/main` at `190f605d2` (2026-12-09) and issue #4563 closed as completed. No product code change was required.
