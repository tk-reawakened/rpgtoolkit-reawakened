---
id: 213
type: bug
title: "Preserve comment-only lines when editing block recipes"
parent: epic-editor-p1
after: [26]
tracker_id: "#5067"
severity: P2
refined: false
hitl: false
risk: medium
---

# Preserve comment-only lines when editing block recipes

## Description

Editing another property in a block-style recipe can discard comment-only lines inside the replaced YAML node.

## Reproduction

1. Open a native artwork source with a block-style recipe containing a comment-only line.
2. Change a different property in that recipe and save.
3. Confirm the comment-only line is missing from the saved source.

## Cause hypothesis

The writer replaces the YAML node with serialized modeled fields, while comment-only lines are not represented in the recipe data.

## Acceptance Criteria

A focused regression test proves that editing a different recipe property preserves an untouched comment-only line. If the current implementation already preserves it, record the reproducing test and close the issue without a product change.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5067
- Independent review evidence: https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/5065
