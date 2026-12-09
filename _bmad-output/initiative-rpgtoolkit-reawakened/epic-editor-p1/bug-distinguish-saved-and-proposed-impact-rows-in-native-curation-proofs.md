---
id: 112
type: bug
title: "Distinguish saved and proposed impact rows in native curation proofs"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4471"
tracker_status: done
status: done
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

## Verification

Fixed by commit `9413e0d2c0`, carried in PR #4473.

- Both impact rows are asserted explicitly with anchored patterns, `outputBinding.slots[0]: saved:` and `outputBinding.slots[0]: unsaved:`: `tools/editor-vscode-test/native-curation-journey.ts:78-79`.
- CI lane: job `browser (editor-web)` in run [48386186801](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48386186801) at `8cc11e8e1`, success. Log: `tools/browser/tests/editor-tileset-curation.spec.ts:514:1 › browser native curation preserves animated copies and freshly stamps the saved managed brush (21.1s)`, which calls `runNativeCurationCopyProof` at spec `:529`. Journey, fixture and spec are byte-identical between `8cc11e8e1` and `14634a209`.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `14634a209` (2026-12-09) and issue #4471 closed as completed the same day. No product code change was required.
