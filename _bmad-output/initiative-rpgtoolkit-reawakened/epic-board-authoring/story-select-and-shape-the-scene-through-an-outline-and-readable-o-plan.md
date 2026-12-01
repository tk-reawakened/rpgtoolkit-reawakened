---
title: "Select and shape the scene through an outline and readable overlays"
type: feature
ticket: 2
status: draft
route: full
route_source: auto
risk: medium
context: ["docs/design/board-authoring.md", "docs/design/editor-design-language.md", "docs/spec/formats/board.md", "docs/spec/formats/native-tile.md", "docs/spec/formats/native-asset-pack.md"]
---

<frozen-after-approval reason="Board outline and overlays acceptance">

## Intent

Select what is on the map without changing it: name it in a scene outline, show it on the canvas, and edit that exact record in the inspector. Make walls and walk-behind areas recognizable at a glance without interfering with play.

## Boundaries & Constraints

- Follow the [connected board mock](../../../docs/design/connected-editor/README.md#boards-and-artwork): keep project navigation separate; put the scene outline near the canvas and keep properties in the contextual shelf; collapse the outline by name at narrow widths. Use shared host colours and solid/dashed cues with text, not colour alone. In VS Code use the host's native placement.
- One selection per live view; outline, pointer disambiguation and inspector read/write that selection. Legacy targets stay family + stored slot and take 30.1's stale-target protection. Names are honest author-facing fallbacks (for example `Wall 2`, `gate.png`, `Talk to guard.prg` when stored as that reference, `Inline program 3` otherwise); no new fields or independent identity mapping. Optional annotations are 30.8.
- Keep the board compositor, coordinates, layer semantics and authored data. Choose by hit testing existing visible geometry and asset bounds; no scene inference from names or guessed collision. Lock and visibility are view-only and independent. A runtime-enabled field only appears where the provider actually defines it.
- Open the existing tile/asset collision provider where it owns geometry; the board edits board-owned vectors and legacy tile types through their normal providers. Neither an overlay nor an outline row can change a shared asset on its own. No replacement for the existing native scene/asset editor, collision engine, asset browser or document lifecycle.
- Start implementation only after 30.1 is merged; re-check the active-view routes and provider availability at the merge revision. Epic 12 is complete. The owner relaxed Epic 13 only for 30.1 and 30.2.

## I/O & Edge-Case Matrix

| Scenario | Given / when | Then |
| --- | --- | --- |
| Same selection from three paths | Select a vector/image/sprite/program by canvas, outline, or overlap list | The exact row kind/slot, canvas mark and inspector agree. Selection alone changes neither bytes nor undo history. |
| Cross-family overlap | Place an image, item-backed sprite and interaction over the same point | The pointer exposes all eligible candidates, ordered consistently by existing visual order with stable ties. Keyboard can reach every candidate and an existing list alternative. Cancel keeps the current selection. |
| Layer and origin | Two candidates line up across layers; hide/lock one; visit a linked asset and return | Pointer candidates respect active-layer/visibility boundaries. Selecting a row explains its hidden/locked state; an explicit layer change reveals it. Returning restores this specific view's selection, layer and viewport. |
| Exact geometry | Edit an open or closed wall and a walk-behind area with points, then undo, redo and reopen | Pixel fields, active layer and snap state agree with the canvas on top-down and supported isometric boards. Vertex numbers and source/raw details are available on demand. Unedited fields and ordering survive. |
| Runtime independence | Hide outlines and lock their edits with overlapping collision and trigger data | The render affordance/available targets change, but raw board bytes, collision/trigger values and behavior do not. Avoid a persisted runtime toggle where that provider has none. |
| Shared tiles and assets | Select a legacy collision tile or follow an existing native tile/asset geometry reference | Use the existing tile/vector or native provider. Distinguish edits to this board from edits to a reusable asset. It is possible to return to the original board without losing context. |

</frozen-after-approval>

## Code Map

- `packages/editor-model/src/board-editor.ts` and `board-objects.ts` — existing active-layer visibility, hit distance, slot selection, coordinates and editing commands. The current pointer hit returns one candidate restricted to the active mode. Expose candidate targets for the Select tool; don't change the Draw tool's resume, insertion, or point-edit hit rules.
- `packages/editor-ui/src/board-view.tsx`, `board-canvas.tsx`, `board-inspector.tsx` and the 30.1 board workspace port — share selection and add the outline/overlap surfaces and presentation state. Do not duplicate the controller or dispatch shortcuts from the canvas separately. Use semantic outline sections and native affordances.
- `packages/editor-ui/src/native-geometry-view.tsx`, `terrain-scene-view.tsx` and `scene-pack-placement.tsx` — existing owner-aware tile/pack geometry and native scene placement paths; use supported context/visit links instead of copying or layering a second geometry editor.
- Existing browser + VS Code board-object proofs — use the exact originating fixture board and existing linked tab mechanisms. Author the smallest additional overlap and geometry fixtures needed; no legacy source or whole games.

## Tasks & Acceptance

**Execution:**
- [x] Pin post-30.1 main, reconcile #1720/#1721 and #1850–#1852 and note existing provider capabilities with source anchors.
- [x] Add shared candidate selection and outline navigation. Update the current mode/layer as a view choice when appropriate; never dirty the file just by selecting.
- [x] Use the existing shape editor and coordinate conversions for precise geometry. Add named overlays, distinct locking, and on-demand vertex/source detail with real keyboard and contrast paths.
- [x] Prove the layer, undo/save, overlap and view restoration matrix in browser and actual VS Code. Use existing linked document and run/test paths.

**Acceptance:**
- The same selected object is visible in canvas, outline and inspector. Pointer and keyboard can select every overlapping eligible object without mutating or renumbering anything.
- Board-owned wall/walk-behind editing preserves exact vertices, layer, snap, modes and same-version format. Supported tile/asset geometry opens in its real provider. Movement, reshape, removal and supported layer operations have the same undo and round-trip semantics as before.
- Show/hide and edit-lock affect only the originating view. Test wrong-layer and hidden-target selection and prove unchanged collision and trigger data. Capture narrow and normal panes in real hosts and compare readability with the concept using a representative room.

## Implementation Notes

- Provider preflight at `4c6e2de96`: #1720, #1721, and #1850–#1852 are closed. The existing board hit test chooses one active-mode candidate; native tile/asset geometry already owns precise shape editing. Recheck both on the 30.1 merge revision.
- 30.1 merged at `ea5919aa9` and #2974 is closed. #1358, #1720/#1721 and #1850–#1852 are closed at implementation preflight; #1359 and the later #1722/#1734 providers remain open. [Board vectors](../../../docs/spec/formats/board.md) remain board-owned. [Native tiles](../../../docs/spec/formats/native-tile.md#geometry-and-program-activation) and [asset packs](../../../docs/spec/formats/native-asset-pack.md#fields) keep their owning geometry editors, reached from the existing native-scene source controls.
- Compared the Brookvale concept with the browser and VS Code editor. Keep the map central, put the Scene outline beside it when there is room, and collapse the outline by name in a narrow pane. Keep the project tree and the inspector separate, using VS Code’s own inspector placement. Avoid carrying over demo-only names and controls that have no stored record.

## Plan Change Log

## Review Triage Log

- [#3804](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3804): reject a vector move or type change into a locked group and make a rejected drag leave no pending preview.
- [#3805](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3805): use registered guide commands in both views; preserve keyboard focus when Reveal removes its own button; keep advanced and exact-edit controls reachable.

## Verification

- `pnpm exec tsc -b`, browser and VS Code proof type checks, scoped ESLint, and 145 focused board model/UI and command allow-list tests passed. The lock regression and the three selection paths have focused coverage.
- Browser: `TKR_BROWSER_SUITE=editor-web pnpm exec playwright test editor-board-objects.spec.ts --workers=1`. The scene outline journey checks pixel and byte round-trips for top-down closed geometry and both isometric layouts with an open wall, cross-family choices, keyboard reveal and cancel, split-view isolation and linked return. Captured wide dark and narrow forced-colors panes.
- Packaged VS Code Web: `TKR_VSCODE_BOARD_OUTLINE_PROOF=1 node tools/editor-vscode-test/run.mjs --extension extensions/editor --workspace docs/spec/examples/game --game Main/example.gam`. The same shapes and view-local states passed with the native inspector and native tab groups. Captured light wide and narrow panes.
- The browser clipboard and native-geometry journeys passed. Those existing providers continue to own reusable artwork and collision geometry.
