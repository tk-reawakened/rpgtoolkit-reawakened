---
id: 121
type: bug
title: "Allow strict reads of shared managed payloads for nested games"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4481"
tracker_status: done
status: done
hitl: false
risk: high
---

# Allow strict reads of shared managed payloads for nested games

## Description

A valid nested-game brush uses workspace-root .tkr-artwork-pixels content; curation rejects the canonical PNG outside its game inventory although the real brush provider accepts it.

## Acceptance Criteria

Verify: Admit canonical shared payloads only as strict read-only dependencies, pin and revalidate bytes, and keep publication targets within the owning game.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding F2: `packages/editor-model/src/tileset-curation-artwork.ts:9–15; tileset-curation-project.ts:97–105,227–234`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4481
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Fixed by commit `9413e0d2c0`, carried in PR #4473.

- A canonical `.tkr-artwork-pixels/<sha256>.png` is admitted as a strict read-only dependency only for a nested owning game, with pinned and revalidated bytes: `packages/editor-model/src/tileset-curation-project.ts:266-284`; artwork is built over those pinned reads: `packages/editor-model/src/tileset-curation-artwork.ts:9-15`.
- Covering test: `packages/editor-model/test/tileset-curation-project.test.ts:150`. `node --test packages/editor-model/test/tileset-curation-project.test.ts` -> 18 pass, 0 fail (391.0 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `14634a209` (2026-12-09) and issue #4481 closed as completed the same day. No product code change was required.
