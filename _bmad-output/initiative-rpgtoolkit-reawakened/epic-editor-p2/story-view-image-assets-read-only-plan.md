---
type: feature
title: "View image assets read-only"
ticket: 18
status: done
risk: low
---

# View image assets read-only

## Scope

Open BMP, PNG, GIF and JPEG assets in a read-only viewer (T-83) drawn with the engine's shared image decoding: crisp pixel zoom, a transparency checkerboard, dimensions, and animated GIF playback with the engine's frame timing. It shows the file's own transparency and can preview a chosen colour key as a view setting that is never saved. Selecting an image in the asset picker shows a thumbnail. A file it cannot show reports its name, size and reason.

## Shipped implementation

The feature landed in [#4949](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4949), merge commit `3a148d337b8897e57a792028905c246b998320fc`, at the owner's request.

- `packages/editor-model/src/image-view.ts` and `image-view-commands.ts`: the DOM-free decode, R-10 first-page frame clock, zoom levels, colour-key copy and the registered viewer commands.
- `packages/editor-ui/src/image-viewer-view.tsx` and the shared `tileset-browser.css`: the read-only overlay, canvas draw and checkerboard.
- `packages/editor-ui/src/asset-picker-view.tsx`: the selected image's thumbnail.
- `packages/editor-model/src/project-tree.ts`, `packages/editor-ui/src/files-view.tsx` and `packages/host-web/src/workbench.ts`: the `viewer` route and the host overlay; image rows say "image viewer", not "cannot be opened".
- `docs/spec/formats/images.md` and `docs/editor-features.md` T-83: the viewing contract.

## Verification

- [PR #4949](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4949) required checks: `gate` pass, `checks` pass, `browser (editor-web)` pass, and the unit shards pass; `tools/browser/tests/editor-image-viewer.spec.ts` exercises the shipped page.
- A parallel implementation existed on `feat/3677-image-asset-viewer` (closed as a duplicate, #4947); this record follows the merged code, not that branch.

## Dependencies and decisions

Requires 11.4 (folder-aware pickers and navigation), shipped. Uses `decodeTexture`/`decodeGif` (AD-28), the `viewer` tree route and ADR 0038 command scopes. No new dependency.
