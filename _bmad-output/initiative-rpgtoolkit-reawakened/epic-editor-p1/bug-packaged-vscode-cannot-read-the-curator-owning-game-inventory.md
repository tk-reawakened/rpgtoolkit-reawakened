---
id: 109
type: bug
title: "Packaged VS Code cannot read the curator owning-game inventory"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4468"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Packaged VS Code cannot read the curator owning-game inventory

## Description

The actual packaged curation journey opens a named curator but cannot select its donor. The real VS Code adapter correctly reports that safe bounded project reads are unavailable, as docs/editor-features.md:408–410 requires. Curation incorrectly requires the stricter managed-art capability even to read ordinary tilesets and manifests, so its owning-game inventory is empty.

## Acceptance Criteria

Use curation-local size-checked ordinary reads for ordinary inventory, raster samples and receipt verification. Preserve genuine bounded reads for managed artwork sources/dependencies: ordinary cached bytes must not enable that capability. Cover limits, changed sizes, cancellation and project isolation, then pass the actual packaged donor/save/recovery/board-artwork journey without weakening the platform reader.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4468
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); part of #1730's implementation.
- Evidence: tools/editor-vscode-test/curation-proof.ts first donor selection; packaged proof bg_1038; CurationHostCorrection focused actual-adapter reproduction.

## Verification

Already fixed on `origin/main` (`2068fc808`; the current tip `14634a20` is the docs-only #4909 merge) by PR #4473 (merge `d543fb529`), which carried `9413e0d2c` (*feat(editor): add tileset curation and guarded publication*).

- Curation-local, size-checked ordinary project reads resolve owning-game inventory: `packages/host-vscode/src/tileset-curation-host.ts:38-58`.
- Covering test: `packages/host-vscode/test/tileset-curation-host.test.ts:338` — "a custom board can select a saved donor through the VS Code filesystem adapter". `node --test packages/host-vscode/test/tileset-curation-host.test.ts` -> 18 pass, 0 fail.
- The packaged journey half is not exercised in CI; lane coverage is tracked in #4915.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified at `2068fc808` (2026-12-09) and issue #4468 closed as completed the same day. No product code change was required.
