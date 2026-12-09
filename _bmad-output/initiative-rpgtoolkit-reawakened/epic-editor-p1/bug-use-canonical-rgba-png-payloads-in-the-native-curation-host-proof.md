---
id: 111
type: bug
title: "Use canonical RGBA PNG payloads in the native curation host proof"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4470"
tracker_status: done
status: done
hitl: false
risk: low
---

# Use canonical RGBA PNG payloads in the native curation host proof

## Description

The real browser refuses native transfer because the managed-artwork fixture uses the generic scene PNG encoder, which chooses indexed color for its three-color sheet. Managed artwork correctly requires static, non-interlaced 8-bit RGBA PNG.

## Acceptance Criteria

Verify: The fixture supplies canonical RGBA bytes with unchanged source pixels and the matching content-addressed filename. The actual browser native copy, rebuild, saved-brush reorder, fresh stamp and reopen journey passes without weakening production validation. Packaged VS Code still refuses managed inputs it cannot read with a strict bound.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4470
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction is within its existing acceptance scope.

## Verification

Fixed by commit `9413e0d2c0`, carried in PR #4473.

- The managed payload is authored with `managedRgbaPng` and content-addressed as `.tkr-artwork-pixels/<sha256>.png`: `tools/editor-vscode-test/curation-fixture.ts:129-130`; `encodeScenePng` supplies only the ordinary scene sheet at `:128`.
- CI lane: job `browser (editor-web)` in run [48386186801](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48386186801) at `8cc11e8e1`, success. Log: `tools/browser/tests/editor-tileset-curation.spec.ts:514:1 › browser native curation preserves animated copies and freshly stamps the saved managed brush (21.1s)`. Fixture, journey and spec are byte-identical between `8cc11e8e1` and `14634a209`.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `14634a209` (2026-12-09) and issue #4470 closed as completed the same day. No product code change was required.
