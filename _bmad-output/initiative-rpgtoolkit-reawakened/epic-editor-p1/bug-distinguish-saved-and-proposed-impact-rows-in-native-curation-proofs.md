---
id: 112
type: bug
title: "Distinguish saved and proposed impact rows in native curation proofs"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4471"
tracker_status: in-progress
status: in-progress
hitl: false
risk: low
---

# Distinguish saved and proposed impact rows in native curation proofs

## Description

The real browser proof uses a locator that matches both saved and unsaved native output-binding impact rows. Playwright correctly refuses the ambiguous locator before publication can be tested.

The same shared and packaged proof selectors use command-palette titles instead of the rendered `Select brush` and `Stamp brush` button names, preventing the positive and refusal journeys from reaching their assertions.

## Acceptance Criteria

Verify: The shared browser and packaged VS Code journey asserts both provenance-labelled rows explicitly, without selecting an arbitrary first match, and proceeds through publication and saved rebuild. Both managed-brush journeys use the actual rendered controls, proving a fresh stamp in the browser and unchanged-file refusal in packaged VS Code.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4471
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction is within its existing acceptance scope.
