---
id: 78
type: bug
title: "Curation host proofs are omitted from static verification"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4437"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Curation host proofs are omitted from static verification

## Description

Both proof typechecks reported success without compiling the new curation entry points. The first browser run stopped at a missing filesystem import; including its dependency graph exposed missing core fixture imports too.

## Acceptance Criteria

The existing browser and packaged VS Code proof typechecks include their curation entry points and dependencies. Both typechecks pass, and the real host journeys reach and verify their curation interactions rather than failing during fixture setup.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4437
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this correction completes its required host verification.
- Evidence: `tools/browser/tsconfig.tests.json:16`, `tools/editor-vscode-test/tsconfig.test.json:11`, and the browser proof's `ReferenceError: readdirSync is not defined` on 2026-12-05.
