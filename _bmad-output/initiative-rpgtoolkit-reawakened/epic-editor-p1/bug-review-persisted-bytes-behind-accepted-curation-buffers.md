---
id: 44
type: bug
title: "Review persisted bytes behind accepted curation buffers"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4403"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Review persisted bytes behind accepted curation buffers

## Description

After failed Save, review compares the accepted buffer with itself instead of the persisted tile order and does not distinguish partial disk bytes from valid intervening saved work.

## Acceptance Criteria

Fresh review shows the persisted before-version as a replacement and requires fresh index consent. Ordinary Save stays blocked. Explicit repair can save the reviewed proposal over damaged persisted bytes without a separate Keep Local conflict operation; valid later saved content is refused and preserved even when repair is requested.

The new recovery checkpoint stores exactly the reviewed persisted Before bytes, while receiving authority separately checks the accepted open buffer. Explicit repair accepts a decodable file with an invalid extension/version/detail tuple as malformed input, not valid intervening work; unrelated malformed documents still block publication.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4403
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction is within its existing acceptance scope.
- `packages/editor-model/test/tileset-curation.test.ts`: original, partial and later persisted-byte recovery cases.
- `packages/editor-model/test/checkpoint-groups.test.ts`: persisted checkpoint Before remains distinct from the reviewed accepted buffer.
- `packages/editor-model/test/tileset-curation-recovery.test.ts`: explicit repair of a decodable invalid extension/version/detail tuple.
