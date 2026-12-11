---
title: "Edit interactions and board exits through the selection inspector"
type: feature
ticket: 5
status: done
route: full
route_source: auto
risk: high
tracker_id: "#2982"
tracker_status: done
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2982"
context: ["docs/design/board-authoring.md", "docs/spec/editor/interaction-exits.md", "docs/editor-features.md", "docs/spec/formats/board.md", "docs/spec/engine/rpgcode-functions.md", "docs/spec/engine/movement-and-collision.md", "docs/adr/0022-shared-editor-authoring-contracts.md", "docs/adr/0038-every-editor-action-is-a-registered-command.md", "docs/adr/0049-browser-editor-is-the-go-live-host.md"]
---

<frozen-after-approval reason="Interaction inspector grouping and the one recognised board exit">

## Intent

The board inspector presents a program region and a placed object in the owner-accepted order **Name, When, Then, Only if, Placement**, keeping every stored field. The only common action it may show as structured fields is a board exit written as one inline `send(...)` statement. That form gets Destination, X, Y and Layer fields; every other source remains directly editable. **Pick arrival** opens the destination board, asks for one point, and applies it to the originating interaction through one undoable edit, with Apply and Cancel. It never moves the destination's player start, creates a reverse link or converts arbitrary RPGCode to sentences.

## Dependency reconciliation

- #2976 (30.2, selection and outline) and #2980 (30.4, linked definitions) are merged; the inspector already has contextual selection, draft tracking, reference rows and the #2609 visit/return contract.
- #2983 (30.6) owns board settings, images and atmosphere; #1743 (13.19) is not absorbed. Directional board links remain board connections, not interactions.
- Epic 29 owns item/character/enemy definition internals (#1722, #1734). This story opens no definition editor and adds no second reference surface.
- Host providers are present: `host-web` resolves boards through the owning game layout (`referencePath`, `workspace.open`) and mounts every tab in one workbench; VS Code remains Phase 2 but the shared component keeps compiling without the new host hooks.

## Reference contract

`docs/spec/editor/interaction-exits.md` is the normative narrow contract, written before the code (G7). It fixes:

- The inspector order and which stored fields each section keeps.
- The one recognised inline form: optional `#`, `send` without case sensitivity, a double-quoted `.brd` destination, two integers and an optional layer, optional spaces, optional `;`, one line.
- Units: destination `coordType` bit 4 → zero-based board pixels; otherwise one-based tile coordinates; layer one-based and within the destination.
- One field rewrite touches one argument; `#`, spacing, quotes, an omitted layer and `;` survive. Clearing the layer removes its comma.
- Pick arrival: captured origin path/slot/source/revision, Apply/Cancel, no destination player-start or reverse-link change.

## Implementation

- `editor-model/src/board-exits.ts`: `parseBoardExit`, `rewriteBoardExit`, `validateBoardExit`, `boardExitArrivalPoint`, `boardExitEdit`, plus the host port types (`BoardExitTarget`, `BoardArrivalPickRequest`, `BoardArrivalPickOutcome`, `BoardExitDescription`). Pure: no DOM, I/O, timers or platform globals.
- `board-inspector-commands.ts`: four registered commands — Open destination, Pick arrival, Apply picked arrival, Cancel picked arrival — with plain-then-technical help. No button carries action code.
- `board-objects-view.tsx`: programs and sprites regrouped into the five sections; recognised-exit fields rewrite only their argument; Apply re-reads the destination through `describeBoard`, validates, and uses the captured `programs` array as the precondition when only the call changed. A host without `describeBoard` shows the recognised call as source, not fields it cannot check.
- `board-canvas.tsx` / `board-view.tsx` / `mount.ts`: an arrival-pick mode that resolves with the clicked cell (or Escape/close) and changes no document; the board view exposes one `requestArrivalPick` handle.
- `host-web`: `describeBoard` resolves the destination through the owning game's Boards folder; `pickArrival` opens it in a tab and calls the destination view's pick handle.
- `docs/editor-features.md` T-26 records the grouping and exit contract; the design page links the spec.

## Acceptance mapping

1. **Fields preserved.** Programs keep trigger bits (step/key, repeat, stop movement), repeat distance, layer, points, conditions, run-once and inline/file source. Sprites keep trigger, repeat, loading condition, activation and multitask overrides, position and layer. The grouping adds no field and changes no stored value.
2. **Only lossless common actions become controls.** `parseBoardExit` accepts exactly the documented form; comments, continuations, decimals, single quotes, escapes and second statements stay source. The fields are absent without a host that can read the destination. No event builder or sentence conversion exists.
3. **Exit visit and pick.** Open destination uses a board tab. Pick arrival captures the origin, opens the destination, and either applies one originating edit or changes nothing; the destination player start and reverse links are untouched.
4. **Lifecycle.** Apply refuses a stale draft, changed slot, changed source, closed view or project switch. Escape/cancel and a closed destination change nothing.

## Verification

- `node --test packages/editor-model/test/board-exits.test.ts` — every accepted form, every opaque form, each rewrite, every refusal reason, units on tile and pixel boards, and the captured-slot edit.
- `node --test packages/editor-ui/test/board-objects-view.test.ts` — section order, one-argument rewrite, opaque source, pick/apply and an out-of-bounds pick refusal.
- Typecheck `packages/editor-model`, `packages/editor-ui`, `packages/host-web`; run the command check, generated help check and the browser exits spec on the web host.
- Perturbation: remove the exit rewrite and the inspector test fails; remove the destination validation and the out-of-bounds pick test fails; remove the origin capture and the stale-pick path has no guard to assert.

## Out of scope

A general visual event builder, route inference, automatic reverse links, second action language, board connections/settings/atmosphere, definition editors, or a new file format.

## Merge record

Implemented and delivered by PR #4987 (merge `b0692ac2e58921c3d94b9b54f17b637d32a1b73f`), 2026-12-10; issue #2982 closed as completed. `gate` was green at `bb4772a21` after the macOS desktop lane recovered; `browser (editor-vscode)` is advisory and red at the same head (#4930 family), all other lanes green. The board inspector groups programs and sprites into Name, When, Then, Only if and Placement, keeps every stored field, and exposes structured Destination/X/Y/Layer fields only for a losslessly recognised inline `send(...)` exit; Pick arrival resolves through one originating edit with Apply/Cancel and never moves the destination player start.
