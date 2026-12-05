---
id: 175
type: bug
title: "Prove curation leaves generated outputs untouched until provider rebuild"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4535"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Prove curation leaves generated outputs untouched until provider rebuild

## Description

The actual host proof checks TST/TAN outputs only after saveScene; an illicit curator write can be hidden by the subsequent legitimate provider rebuild.

## Acceptance Criteria

- Assert initial generated paths absent or byte-identical immediately after curation, then independently verify the provider-generated files in both host callers.
- Preserve the approved curation contract and verify the affected consumer after the final edit.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4535
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473; review at `cef66a19f1`: `tools/editor-vscode-test/native-curation-journey.ts:94–103`.
