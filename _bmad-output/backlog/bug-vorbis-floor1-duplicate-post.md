---
id: 87
type: bug
title: "Vorbis floor-1 parser lacks a duplicate-post regression"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#3713"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3713"
refined: true
hitl: false
risk: low
severity: P3
---

# Vorbis floor-1 parser lacks a duplicate-post regression

## Description

The bounded Vorbis setup reader now rejects a floor-1 X coordinate that duplicates an earlier post or an implicit endpoint, but the regression named by #3713 was never added. The existing malformed-setup table exercises the 65-post maximum, not a duplicate of implicit endpoint 0 or `2^rangebits`, and not a duplicate explicit post.

## Evidence

- `packages/core/src/formats/audio/vorbis-setup.ts` seeds `floorXs` with implicit endpoints 0 and `1 << rangeBits`, then rejects a read X that already appears and rejects a 66th post.
- `packages/core/test/format-audio.test.ts` covers malformed floor-1 subclass books and the maximum count, but its generator always writes distinct one-based posts.
- Removing the duplicate check makes the new regression fail; restoring it makes the file pass.

## Cause

The setup reader was fixed by #3733 (tracked by #3718), but the issue's required duplicate-post regression was left out. Without it, a later change can drop the duplicate guard while the malformed table still passes.

## Acceptance Criteria

1. **Implicit origin is protected**
   **Given** a floor-1 setup whose first explicit X is 0
   **When** the bounded setup reader parses it
   **Then** it returns a typed format failure.
2. **Implicit endpoint is protected**
   **Given** a floor-1 setup whose explicit X equals `2^rangebits`
   **When** the reader parses it
   **Then** it returns a typed format failure.
3. **Explicit posts are unique**
   **Given** two explicit floor-1 posts with the same X
   **When** the reader parses them
   **Then** it returns a typed format failure.
4. **Independent posts still work**
   **Given** two distinct explicit posts below the endpoint
   **When** the reader parses them
   **Then** the stream keeps its 60-tick length.
5. **The guard is load-bearing**
   **Given** the duplicate check is removed from the reader
   **When** the new cases run
   **Then** at least one fails.

## References

- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3713
- implementation — `packages/core/src/formats/audio/vorbis-setup.ts` (floor-1 branch)
- regression — `packages/core/test/format-audio.test.ts`
- related — #3718, #3733 (the setup-validation fix)

## Notes

- Decision (2026-12-06): extend the synthetic Vorbis setup generator with explicit floor-1 points and add one valid and three invalid cases; no production code changes.
- The test file passes 34/34 with the guard and fails when the duplicate check is removed.
