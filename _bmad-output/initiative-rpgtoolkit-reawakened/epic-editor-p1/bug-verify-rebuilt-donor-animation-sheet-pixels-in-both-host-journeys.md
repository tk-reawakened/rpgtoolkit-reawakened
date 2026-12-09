---
id: 187
type: bug
title: "Verify rebuilt donor animation sheet pixels in both host journeys"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4551"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Verify rebuilt donor animation sheet pixels in both host journeys

## Description and acceptance

Proof validates donor TAN and board but not the generated donor TST containing referenced animation frames. Decode and assert its referenced pixels after rebuild in both hosts.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4551
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Independent review of PR #4473 at `1bf51670e8`, `tools/editor-vscode-test/native-curation-journey.ts:100–107`.
- Epic #1359 has reached GitHub's native sub-issue limit; this issue is linked through the Project and this ticket.

## Verification

Already fixed on `origin/main` at `190f605d2`, carried in PR #4473.

- `tools/editor-vscode-test/native-curation-journey.ts:115-119` decodes the rebuilt donor TST (`Tiles/curation-animated-output.tst`) and asserts each referenced tile's first pixels (`[23,151,71]`, `[31,63,215]`, `[207,31,47]`), not just the donor TAN/board. It also checks the native output TST and the saved animation frames.
- Web host: the shared journey is invoked by `tools/browser/tests/editor-tileset-curation.spec.ts:514`, green in CI run [48413150098](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48413150098), job `browser (editor-web)` 148696399214 at `90213985b`.
- Packaged VS Code host: same journey via `tools/editor-vscode-test/curation-proof.ts:1063`. That packaged mode is not yet CI-gated; the lane gap is tracked by #4915.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `origin/main` at `190f605d2` (2026-12-09) and issue #4551 closed as completed. No product code change was required.
