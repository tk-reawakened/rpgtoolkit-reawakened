---
title: "Open and create linked definitions in their own editor tabs"
type: feature
ticket: 4
status: done
route: full
route_source: auto
risk: high
tracker_id: "#2980"
tracker_status: done
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2980"
context: ["docs/design/board-authoring.md", "docs/design/definition-authoring-workspace.md", "docs/editor-features.md", "docs/adr/0022-shared-editor-authoring-contracts.md", "docs/adr/0031-owned-art-editor-with-permissive-reuse.md", "docs/adr/0038-every-editor-action-is-a-registered-command.md", "docs/adr/0049-browser-editor-is-the-go-live-host.md"]
---

<frozen-after-approval reason="Board-origin linked definition visits and creation">

## Intent

The board inspector edits **this placement on this board**. Its references name the shared definition or program they point at and offer **Open**, which shows that file in its own editor tab through the existing #2609 visit contract. **Choose existing** and, where the host can make that kind of file, **Create new** attach only the chosen or successfully created file to the placement, through one named board edit. Returning to the board restores the same board, selection, tool and viewport. No second visit mechanism, document model or creation path is added.

## Dependency reconciliation

- #2974 (30.1), #2978 (30.3), #1722 (29.7) and #1734 (29.8) are closed; 13.5 (#1730) merged its curation provider in PR #4473. `tickets.toml` already records `after = [1, "29.7", "29.8", "13.5"]`.
- #2609's visit contract is `packages/editor-model/src/visits.ts` (`createVisits`, `visit`, `returnFromVisit`, `originViewKey`) and is reused unchanged. `host-web` already routes linked Open through it (`packages/host-web/src/workbench.ts`), including returning to the exact split view.
- #2652 (VS Code phase-2 lifecycle) and #1723 (broad connected-authoring services) are not re-opened here. Per ADR 0049 the go-live proof is the browser host; VS Code remains Phase 2 and its shared components must keep compiling.

## Boundaries & Constraints

- Only board-origin references. #2982 owns interactions/exits and #2983 owns board settings, images and atmosphere; neither is absorbed.
- Reuse the existing providers: `visits.visit`, `workbench.open`/`returnFromVisit`, the shared `ReferenceCreation` contract (#4972), `kindForPath`, and the item/enemy/character editors. Add no second tab system, picker, document store, save path or file format.
- A board placement's sprite reference is `.itm` only. `.tem` and `.ene` are opened through character and enemy editors, never written into a board's item field. No placement conversion is invented.
- Every user-triggered action is a registered command with the plain-then-technical description (ADR 0038). Reference-row controls dispatch commands; they carry no action code.
- `editor-model` stays pure (G1–G3): no DOM, I/O, timers or platform globals. The kind gate lives in one exported resolver.
- Creating a file is the host's own New command through `ReferenceCreation`; the editor never writes a path itself. Attachment is one `set-board-fields` edit carrying an explicit label and a precondition on the captured target.

## Reference contract

One exported model resolver, `boardReferenceDescriptor(kind, reference)`, is the single place that decides whether a board reference is openable and what it is:

| Role | Accepted | Shown as | Refusal (no visit, no attach) |
| --- | --- | --- | --- |
| `program` | `.prg` | Program | Inline RPGCode is not a file; other extensions say a program file is needed |
| `item` | `.itm` | Item definition | `.tem`/`.ene`: open it from Characters or Enemies; it is not an item definition. Other extensions are refused |
| `image` | `.tbm` | Tile bitmap | Other pictures have no tile-bitmap editor; replace them with Choose image |
| `board` | `.brd` or `.prg` | Board or Program | Other extensions are refused |
| `thread` | `.prg` | Board thread program | Empty or non-program references are refused |

The resolver returns the kind label, the file's display name and the project-relative path, or a sentence-safe refusal. Empty references are "empty", not "wrong kind". `boardReferenceEdit(snapshot, role, index, field, reference, label)` returns the one `set-board-fields` command that attaches a reference to the captured placement, with `precondition: { <mode>: snapshot[mode] }` so the document itself refuses a stale target. `SetBoardFieldsCommand` gains an optional validated `label`; the board codec uses it for the edit history, defaulting to today's labels when absent.

## Inspector surfaces

- **Programs mode:** "Shared definition · Program" with the file name, Open and (when the host supports `programs`) New. Inline code stays an inline textarea with no file actions.
- **Sprites mode:** "Shared definition · Item" with the file name and Open/Choose; no New, because no host provider creates items. "Placement on this board" groups the activation and multitask program overrides and every other placement field.
- **Images mode:** "Board image · Tile bitmap" with Open only for `.tbm`; the existing explanation stays for other pictures.
- **Board properties:** directional links and board threads name their kind and target and use registered Open commands.
- Type/name text is data (`data-reference-kind`) so a test asserts the document, not styling.

## Creation, attachment and cancellation

1. New… is offered only when `canCreateReference` says the host can make that kind; otherwise the command is absent or disabled with its reason.
2. Creating captures the placement (document, view, mode, index, stored record) before the host dialog. After it resolves, the view is attached and the revision, selection, lock and record are unchanged, or the attach is refused with a reason.
3. A successful create attaches with one labelled edit, for example `Attach new program to the placement`. Cancel or host write failure attaches nothing. A file created before a refused attach is named back to the author and left in the project; there is no invented multi-file rollback.
4. A delayed creation after another board is focused attaches only to the original, still-valid placement, or refuses. It never consults a mutable global selection.
5. New is disabled while the placement has an unapplied draft, so creation cannot discard typed work.

## Returning

The #2609 contract already re-shows the originating board view (`originViewKey`) rather than a same-file tab. The browser journey proves the board tab, object mode, selected slot, zoom/viewport and unapplied field values are unchanged after Open and Return. No duplicate editable model is created: the item/program tab edits the one workspace document.

## Code Map

- `packages/editor-model/src/board-references.ts` — `boardReferenceDescriptor`, `boardReferenceEdit`, role/field types.
- `packages/editor-model/src/board-document.ts` — optional validated `set-board-fields` label, honoured by `label()`.
- `packages/editor-model/src/board-inspector-commands.ts` — choose/create/open reference commands and board-settings Open commands.
- `packages/editor-model/src/index.ts` — exports.
- `packages/editor-ui/src/board-objects-view.tsx` — reference rows, kind/name text, shared-vs-placement labels, dispatch-only controls, stale-target guard.
- `packages/editor-ui/src/board-properties-view.tsx` — link/thread Open commands.
- `packages/editor-ui/src/board-view.tsx`, `mount.ts` — carry `ReferenceCreation` to the inspector.
- Tests: `packages/editor-model/test/board-references.test.ts`, `packages/editor-ui/test/board-objects-view.test.ts`, `packages/editor-ui/test/board-properties-view.test.ts`, `tools/browser/tests/editor-board-linked-definitions.spec.ts` (with the existing board-objects spec kept green).
- No `host-web` code is expected beyond the existing `createReference` (`programs`, `animations`).

## Tasks & Acceptance

1. Model resolver and kind gate, with `.itm`-only sprite semantics and refusals for missing/wrong kinds.
2. Board reference rows show kind/name and use registered Choose/Open/New commands; placement vs shared labels are explicit.
3. Create-new attaches through one labelled edit with a stale-target precondition; cancel, write failure and refused attach behave as above.
4. Board properties links/threads open through commands; repeated ordinary Open focuses one view and splits share the one document.
5. Browser journey: open a board, select a placed sprite, open its item, edit, return to the same board selection and viewport, create a program from a placement, attach, undo, save and reopen.

Acceptance is the matrix and the issue's five criteria, proved in the browser host (ADR 0049).

## Verification

- `pnpm typecheck`, `pnpm lint`
- `node --test` on `packages/editor-model/test/board-references.test.ts` and the touched editor-ui tests; each under 1 s and perturbation-checked
- `node tools/editor-ui-toolchain/command-check.mjs` (allow-list counts only go down)
- `pnpm command-docs:check`
- `TKR_BROWSER_SUITE=editor-web npx playwright test tools/browser/tests/editor-board-linked-definitions.spec.ts tools/browser/tests/editor-board-objects.spec.ts --workers=1`

## Out of scope

- #2982 interactions/exits and #2983 board settings/images/atmosphere.
- VS Code runtime proof (ADR 0049 Phase 2); shared packages keep building and host-vscode tests stay green.
- Creating items, characters, enemies or boards from a board placement where no host New provider exists.

## Plan Change Log

- 2026-12-10, after the browser lane: board directional links hold a board **or** a program (T-27), so the `board` role accepts `.prg` as well as `.brd` and labels it by its extension. The board-properties proof caught the `.brd`-only refusal; no fixture or proof was changed.
- 2026-12-10: implemented. The five reference rows are per-row commands (`choose`/`create`/`open`), creation attaches with `precondition` on the captured family array, and the browser journey is its own spec. Command-check allow-list counts fell from 8 to 2 (board objects) and 4 to 2 (board properties).
- 2026-12-10: plan created. #1722/#1734 closed; 30.1/30.3 merged; #2609 visit contract reused; browser host is the go-live proof per ADR 0049.

## Review Triage Log

## Merge record

Implemented and delivered by PR #4985 (merge `aa26256237ceb3315c047a58680e29797877d78c`), 2026-12-10; issue #2980 closed as completed. `gate` was green at `43ffa8fd5` with `browser (editor-web)` passing; `browser (editor-vscode)` is advisory and also red at base `670a28227` with the same `Open level-up program` locator (#4930). The board inspector names each supported reference's kind and file, opens it in its own tab, returns to the same selection and viewport, and creates a program through the host's New path and one named board edit. Board directional links accept `.brd` or `.prg` and are labelled by extension.
