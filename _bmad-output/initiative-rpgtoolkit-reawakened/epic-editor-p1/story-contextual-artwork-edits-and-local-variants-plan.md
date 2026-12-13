---
type: feature
title: "Contextual artwork edits and local variants"
ticket: 24
status: in-review
risk: high
baseline_revision: c86883719ce75c2b87d2cd6cfb443fe1a0ed8883
review: quick
review_source: pinned
---

## Intent

Open artwork from selected board or scene placements with neighbour and usage context, offering shared editing or a new local variant and returning to the original camera and selection through existing navigation.

## Scope and acceptance

1. From a selected tile/region/stamp placement, open its editable source and show board neighbours, the actual selected owner and known uses; uncertain dynamic references must not be presented as a complete use count.
2. Before mutation offer Edit shared, Make unique for these selected uses, or Cancel. The unique route creates an independent source/definition and relinks only the explicitly selected owner/cells, not every matching image.
3. Preserve source collision/under metadata through the existing 12.17 service, not by inferring geometry from recoloured pixels. Selection and view switches never mutate artwork.
4. Use the shared linked-visit navigation to return to the same board/scene camera, layer and selection. Reuse the sheet canvas and palette rather than a second browser or per-host editor.
5. A cancelled or failed multi-document variant operation retains originals and recoverable per-file state under ADR 0022. Do not promise cross-document atomic undo or save.
6. Verify a shared shelf seam in two scenes and a roof recoloured only in one scene; inspect persisted references, source pixels, collision/under and navigation, including undo/recovery and refusal cases.

## Verification

Repair a shelf seam shared by two scenes, then make one selected roof unique and recolour it, proving the other scene is unchanged, collision/under metadata survives, return context is restored and partial save failures remain recoverable.

## Dependencies and decisions

Prerequisites: 13.23, 12.16, 12.17. Owner-approved breakdown; the corresponding tracker issue is recorded in tickets.toml. Contract choices still require the approval specified in 13.21. Read the [epic](epic-editor-p1.md), [owner refinement decisions](discovery/art-workspace-refinement.md), [research](../../../docs/findings/pixel-art-platform/research.md), [ADR 0022](../../../docs/adr/0022-shared-editor-authoring-contracts.md) and [ADR 0031](../../../docs/adr/0031-owned-art-editor-with-permissive-reuse.md). A-3 maps to CAP-16. No code implements an unsettled format/timing choice before 21's normative approval. Keep model/host boundaries, permissive licensing and fast focused verification; browser-led presentation is not a deterministic-runtime restriction.

## Implementation record

- **Slice 1 (2026-12-09, browser):** **Edit Tile Artwork** on the board (`board.editArtwork`) opens the artwork of the one
  tile the selected cells hold, or the cursor cell's, through the existing linked visit; Return to board restores the view.
  Tileset tiles and animated tiles only.
- **Slice 2 (board placement context):** a board-origin visit carries read-only owner context into the tileset editor:
  board path, layer, focused/selected cells, in-bounds neighbours, and an exact count of matching uses on that board. The
  source view displays a row-major prefix of at most 100 locations, with an explicit truncation message when needed; it
  does not claim a project-wide inventory or resolve dynamic RPGCode references. A later visit without context clears it.
- **Still open:** contextual entry from placed stamps/native scenes; project-wide known-use inventory and dynamic-use uncertainty
  (acceptance 1); Edit shared / Make unique / Cancel (2); collision and under metadata (3); failure recovery (5); and the
  two-scene end-to-end proof (6).
