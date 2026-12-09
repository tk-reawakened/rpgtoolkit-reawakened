---
id: 100
type: bug
title: "Animated curation thumbnails show the wrong authored cel"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4459"
tracker_status: done
status: done
hitl: false
risk: high
---

# Animated curation thumbnails show the wrong authored cel

## Description

An animated tile can list an unused transparent cel first while its timeline begins with a different, opaque cel. The curator previews `cels[0]` and shows that tile as transparent, but generated TAN playback begins with `timeline.frames[0].cel`. Use that frame's cel to show the same static appearance the native tile contract and scene builder use.

## Acceptance Criteria

Preview the first timeline frame’s cel, including when an unused or transparent cel appears first in the authored cel list.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4459
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/editor-model/src/tileset-curation.ts:579-583` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `99a5aada0` by commit `9413e0d2c0` (*feat(editor): add tileset curation and guarded publication*), carried in PR #4473.

- The native preview takes the first timeline frame's cel: `packages/editor-model/src/tileset-curation.ts:746-747` (`visual.timeline?.frames[0]` then `visual.cels.find((cel) => cel.id === firstFrame?.cel)`), so an unused transparent `cels[0]` is no longer shown.
- Covering test: `packages/editor-model/test/tileset-curation.test.ts:1084` — "native preview depicts the first timeline frame even with a transparent unused first cel". `node --test packages/editor-model/test/tileset-curation.test.ts` -> 58 pass, 0 fail (1393.8 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `99a5aada0` (2026-12-09) and issue #4459 closed as completed the same day. No product code change was required.
