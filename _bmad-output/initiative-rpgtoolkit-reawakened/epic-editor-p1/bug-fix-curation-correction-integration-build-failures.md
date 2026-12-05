---
id: 149
type: bug
title: "Fix curation correction integration build failures"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4509"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Fix curation correction integration build failures

## Description

The corrective pass for tileset curation does not compile when its model, UI and host slices are joined. Retained declarations were removed accidentally, and nullable YAML ranges and a changed history selection were not handled consistently.

## Acceptance Criteria

- Restore the retained manifest validation, browser context and host contracts without weakening their checks.
- The scoped production build and affected caller tests pass after the corrections.

## Evidence

The joined `pnpm exec tsc -b packages/editor-ui packages/host-web packages/host-vscode` exited 2 on the corrective working tree following checkpoint `9413e0d2c0`. Errors included `checkpoint-groups.ts:463`, `tileset-edit.ts:79`, `ShellProps.browser`, and missing host declarations/imports in `custom-editor.ts`, `animation-commands.ts` and `tileset-curation-panel.ts`. This records an integration failure in the current work, not a released-main defect.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4509
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
