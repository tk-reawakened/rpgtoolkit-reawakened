---
type: feature
title: "View image assets read-only"
ticket: 18
status: built
risk: low
---

# View image assets read-only

## Scope

Open BMP, PNG, GIF and JPEG assets in a read-only viewer (T-83) drawn with the engine's shared image decoding: crisp pixel zoom, a transparency checkerboard, dimensions, and animated GIF playback with the engine's frame timing. It shows the file's own transparency and can preview a chosen colour key as a view setting that is never saved. Selecting an image in the asset picker shows a thumbnail. A file it cannot show reports its name, size and reason.

The go-live host is the browser editor (ADR 0049). This story wires the browser workbench only; the VS Code host remains Phase 2 and is not touched.

## Approach

**Viewer, not a document kind.** An image is read-only and has no command stack, save or recovery, so it is a `Tabs.openView` view tab (the same mechanism as the Running game tab), not a `DOCUMENT_KINDS` entry. This keeps `editor-model` free of a fake document whose every command would have to be refused.

- `packages/editor-ui/src/image-asset-view.tsx` mounts the read-only view: decode through `decodeTexture`/`decodeGif` from `@tk-reawakened/core`, draw into a canvas with `imageSmoothingEnabled = false` over a CSS checkerboard, and show the path, dimensions and format.
- **Zoom** is 1×, 2×, 4×, 8× and 16× with a reset, so a pixel is a crisp square at every step.
- **Colour key** is a view setting: an exact RGB match (the rule `core/raster` uses at `raster.ts:219`, alpha ignored) becomes transparent in the drawn copy. The decoded RGBA and the file are never mutated, and the key is discarded with the tab.
- **GIF timing** follows R-10 (`docs/spec/formats/animation.md`): one delay from the first page applies to every page. A first-page delay of 0 uses the editor's 60 Hz floor so the preview cannot spin; the file's own delay is used whenever it is non-zero.
- **Commands (ADR 0038).** The viewer is a `CommandScope`; `image.zoomIn`, `image.zoomOut`, `image.zoomReset`, `image.toggleAnimation` and `image.toggleColourKey` are registered, appear in the palette when the viewer is focused, and are the only action code behind the toolbar buttons. The colour input is a field, not an action, and is not saved.
- **Host wiring.** `host-web` maps the open image path to one view tab keyed by the path, reads the file through `services.fs.readProject`, mounts the viewer in a pane in the primary editor slot, and shows/hides it with the same tab sync as the Running game pane. A decode failure still opens the tab so the reason, name and byte size are visible; a read failure is a status message and opens nothing.
- **Thumbnail.** `AssetPicker` gains an optional `readFile(path)` supplied by the host, and `AssetPickerView` reads the selected candidate's own `path` to draw a small thumbnail for image extensions. Hosts that cannot read project files simply show no thumbnail; they do not invent one.

## Acceptance and verification

- Authored BMP, PNG, GIF and JPEG files display at 1:1 and zoomed; a few pixels read from the canvas equal `decodeTexture`'s straight RGBA for the same file.
- A chosen colour key makes exactly the matching RGB pixels transparent in the view and leaves the file and decoded buffer unchanged; closing the tab discards it.
- `gif-anim89a.gif` advances pages on the first page's delay and pauses when the command is used.
- A corrupt file shows its path, byte size and the decoder's located reason; a read failure shows a message.
- The asset bytes are byte-identical after opening, zooming, keying and closing.
- Every toolbar action runs through its registered command, and the palette lists them while the viewer is focused.
- Selecting an image in the asset picker shows a thumbnail; selecting a non-image shows none.

Tests: `packages/editor-ui/test/image-asset-view.test.ts` for decode, zoom, key, GIF clock, corruption and the command registry; `tools/browser/tests/editor-image-asset-viewer.spec.ts` for the shipped browser page, the Files route, the asset-picker thumbnail and unchanged bytes. The browser test seeds the authored core fixtures plus small authored PNG/JPEG byte strings.

## Dependencies and decisions

Requires 11.4 (folder-aware pickers and navigation), shipped. Uses `decodeTexture`/`decodeGif` from `@tk-reawakened/core` (AD-28), `Tabs.openView`, and ADR 0038's command scopes. No new dependency.

## Key decisions

- **No document kind.** A read-only asset has no save semantics; a view tab avoids a document that would have to refuse every command. Rejected: an `image` kind with a no-op writer.
- **Viewer-owned key.** The colour key is a display filter on a copy, matching the engine's RGB test; it is never written or remembered. Rejected: storing the key in the file or project settings.
- **One delay from the first page.** R-10 is the engine's own reading for an animated GIF; per-page delays would make the preview disagree with the game.
- **Browser only.** VS Code editor capability is Phase 2 (ADR 0049); the shared `editor-ui` view is host-neutral, so Phase 2 can mount it later without a rewrite.

## Implementation and verification

- `packages/editor-model/src/image-asset-commands.ts` and its export: the registered zoom, play/pause and colour-key commands.
- `packages/editor-model/src/asset-picker.ts`: an optional host `readFile`, surfaced as `AssetPicker.readFile`.
- `packages/editor-ui/src/image-asset-view.tsx`, `image-asset.css`, the `mountImageAssetView` entry and the picker thumbnail.
- `packages/editor-ui/src/files-view.tsx` and `shell.tsx`: an optional `onOpenAsset` so Files can hand an image to the host before the document route.
- `packages/host-web/src/workbench.ts`: one image tab per path, its pane in the primary slot with the run-tab sync, and the picker's project reader.

Verification: `node --test packages/editor-ui/test/image-asset-view.test.ts packages/editor-ui/test/asset-picker-view.test.ts` passes; `TKR_BROWSER_SUITE=editor-web npx playwright test tools/browser/tests/editor-image-asset-viewer.spec.ts` passes 4/4 (PNG/BMP/JPEG canvas parity, zoom and colour key, GIF timing and pause, corrupt-file reason, unchanged bytes and the picker thumbnail); `pnpm typecheck` and `pnpm lint` pass.
