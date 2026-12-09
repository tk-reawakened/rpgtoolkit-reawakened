---
id: 91
type: bug
title: "Curator preview images violate the packaged editor CSP"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4450"
tracker_status: done
status: done
hitl: false
risk: high
---

# Curator preview images violate the packaged editor CSP

## Description

The curator creates PNG `data:` URLs for every tile picture and puts them in `<img src>`. Both the ordinary custom-editor and native-scene VS Code HTML restrict `img-src` to `webview.cspSource`, not `data:`, so packaged tile thumbnails and the decoded GPH/ISO previews are blocked. Draw to canvases as the existing tileset browser does, or explicitly support the intended preview URL scheme on both surfaces.

## Acceptance Criteria

Render decoded thumbnails and insertion previews through a CSP-compatible shared canvas path without weakening host CSP; verify real packaged pixels.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4450
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/editor-ui/src/tileset-curation-panel.tsx:98-107` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` (`2068fc808`; the current tip `14634a20` is the docs-only #4909 merge) by PR #4473 (merge `d543fb529`), which carried `9413e0d2c` (*feat(editor): add tileset curation and guarded publication*).

- `TileCanvas` paints with `createImageData`/`putImageData` and encodes no image URL: `packages/editor-ui/src/tileset-curation-panel.tsx:92-101`.
- Covering test: `packages/editor-ui/test/tileset-curation-panel.test.ts:613` — "the named curator region paints gallery and inspector artwork without encoding an image URL" (mocks `toDataURL` to throw). `node --test packages/editor-ui/test/tileset-curation-panel.test.ts` -> 25 pass, 0 fail.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified at `2068fc808` (2026-12-09) and issue #4450 closed as completed the same day. No product code change was required.
