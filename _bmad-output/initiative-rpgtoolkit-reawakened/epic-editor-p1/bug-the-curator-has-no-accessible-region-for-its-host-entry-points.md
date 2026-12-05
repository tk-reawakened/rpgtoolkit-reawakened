---
id: 92
type: bug
title: "The curator has no accessible region for its host entry points"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4451"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# The curator has no accessible region for its host entry points

## Description

Both new end-to-end proofs find the open curator with `getByRole('region', { name: 'Curate tilesets' })`. The panel renders a `CommandScope` with its default `div` element; `aria-label` alone does not give a `div` a region role. The first panel visibility assertion fails even after the curator opens. Render the scope as a labelled section, or use a matching accessible root and locator.

## Acceptance Criteria

Expose the labelled curator as an accessible region and reach it through role-based browser and packaged locators.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4451
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/editor-ui/src/tileset-curation-panel.tsx:234-234` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
