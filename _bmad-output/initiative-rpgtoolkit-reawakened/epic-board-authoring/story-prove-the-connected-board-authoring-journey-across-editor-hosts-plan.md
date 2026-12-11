---
title: "Prove the connected board-authoring journey across editor hosts"
type: feature
ticket: 7
status: done
route: full
route_source: auto
risk: medium
tracker_id: "#2984"
tracker_status: done
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2984"
context: ["docs/design/board-authoring.md", "docs/editor-features.md", "docs/spec/editor/interaction-exits.md", "docs/spec/editor/board-settings.md", "docs/spec/engine/main-loop-and-startup.md", "docs/adr/0022-shared-editor-authoring-contracts.md", "docs/adr/0049-browser-editor-go-live-host.md"]
---

## Intent

Close Epic 30 with one real creator journey on one board: paint a room, shape a wall and a walk-behind area, place an
item-backed person, select the overlapping objects by pointer and by name, follow the shared item and a program source,
return, edit a recognised exit and pick its arrival, set the atmosphere, save, reopen, and run the actual board test.
The individual steps keep their own focused proofs (30.2–30.6); this story proves they connect, that the saved bytes
are the ones the journey observed, and that the board test saves first and runs a fixed snapshot (ADR 0022 D8).

## Dependency reconciliation

- #2974 (30.1), #2976 (30.2), #2978 (30.3), #2980 (30.4), #2982 (30.5) and #2983 (30.6) are closed. Their merged specs
  remain the focused proofs; this story adds the combined journey and does not reopen their surfaces.
- Browser is the go-live host ([ADR 0049](../../../docs/adr/0049-browser-editor-go-live-host.md)); the shipped
  `editor-web` entry (the page the PWA serves) is the primary proof. The desktop editor is the second host because it
  serves the same shared page; VS Code remains Phase 2 per ADR 0049 HOST-2.
- #2652 (VS Code lifecycle, including a hidden/recreated webview) and #1723 (broad connected-authoring services) are
  not reopened. The VS Code-only clause is recorded as unmet, with its owning issue.

## Reference contract

- [Board authoring](../../../docs/design/board-authoring.md): focus follows the active board; auxiliary controls retain
  the target; visits keep the board's selection and viewport; the inspector edits this placement and the tab edits the
  shared definition; a recognised `send(...)` exit gets fields and a pick never moves the destination's player start.
- [Interaction exits](../../../docs/spec/editor/interaction-exits.md) and [board settings](../../../docs/spec/editor/board-settings.md)
  are the refusal contracts N1–N4 assert, not test-authored strings.
- [Board-test startup](../../../docs/spec/engine/main-loop-and-startup.md#reawakened-board-test-startup) and ADR 0022 D8:
  an explicit party/start/seed, save before run, a named save failure, a fixed recorded snapshot, later edits outside
  the run, and three distinct launches.

## Implementation

- `tools/editor-vscode-test/board-journey-fixture.ts` — one authored board derived from the object proof: the same
  vectors, image and item-backed person, a file-backed program region and a separate losslessly recognised
  `send("journey-hall.brd", 1, 1, 1)` region, plus a generated destination board. It uses the shipped example game for
  the main file, tileset and party; no game or legacy source is committed (G7).
- `tools/browser/tests/editor-board-journey.spec.ts` — three tests:
  1. **Journey (C1–C8, N1, N3, N4).** Paint from the sheet; add and shape a wall and a walk-behind area; place a second
     chest sprite through the item picker; choose the overlapping image/person/program at (80, 80) and the same person
     in the inspector; open the shared item and program in their tabs and return; refuse a character file as an item;
     edit the recognised exit, refuse a non-board destination and an out-of-range arrival, close the origin during a
     pick, then pick and apply a valid arrival; preview and apply atmosphere; save, reopen and compare the saved bytes
     and controls. It also captures light, dark, forced-colours and narrow review evidence.
  2. **Focus and lifecycle (issue criterion 2).** Two visible boards, focus switching, auxiliary outline focus, two
     views of one board with independent zoom and shared undo, and an unapplied draft that never follows focus.
  3. **Board test (ADR 0022 D8).** An explicit party/start/seed; the saved board's own start is unchanged; a refused
     save names the board and starts nothing; the first run's snapshot does not mutate while the board is edited; the
     next run records the changed bytes; Test board and normal Run remain distinct.
- `tools/desktop/editor-tracer.spec.ts` — the second host opens the same board, selects the person through the scene
  outline, edits and saves its placement, and observes the saved value after a restart.

## Acceptance mapping

| Clause | Proof |
| --- | --- |
| C1 paint a room | Browser test 1, “C1”; the saved `lut[tileMatrix[0]]` is `village.tst1` |
| C2 shape walls/walk-behind | Test 1, “C2”; saved vectors at the typed vertices and types 1/2 |
| C3 select overlapping objects | Test 1, “C3”; the pointer chooser lists image, person and program; choosing the person sets stored slot 1 |
| C4 place an item-backed person | Test 1, “C4”; the picker writes `objects-chest.itm` and the typed X/Y into the saved sprites |
| C5 follow definition/script and return | Test 1, “C5”; the item name is saved, the program tab opens, and the board returns to the same slot and zoom |
| C6 edit exit/arrival | Test 1, “C6”; the saved program is `send("journey-hall.brd", X, Y, 1)`, and the destination bytes never change |
| C7 atmosphere | Test 1, “C7”; the preview changes the canvas before Apply, and the saved background/type/colour/ambient match |
| C8 save/reopen | Test 1, “C8”; the reopened bytes equal the saved bytes and the controls read the saved values |
| C9 run the actual board test | Test 3; the player frame runs and its tick advances |
| Two boards / focus follows | Test 2; the inspector header follows the active pane |
| Auxiliary-control focus | Test 2; focusing and activating an outline row keeps the board as the target |
| Two views of one board | Test 2; different zoom, one shared undo, saved bytes restored |
| Unapplied draft identity | Test 2; the draft stays with its board/slot and the inactive board's bytes are unchanged |
| Delayed creation/arrival race | `packages/editor-ui/test/board-objects-view.test.ts` (“invalidated asset picker…”) and the arrival capture; the browser picker is modal, so the delayed-picker race cannot be driven through this host's UI |
| Cancel a pick / deleted or closed origin | Test 1, “N3”; a closed origin applies nothing; the cancel path is the existing `editor-board-exits.spec.ts` |
| Hidden/recreated VS Code webview | **Unmet in this host (VS Code Phase 2, #2652).** Not applicable to the browser/desktop page; recorded, never mocked |
| N1 wrong-kind reference | Test 1, “N1”; the item row names the character editor and Open is disabled |
| N2 version-gated setting | **Component proof, not browser:** the core reader refuses the pre-vector minor 2/3 layout before an editor opens (`readBoard` error, ticket 2.8). `packages/editor-model/test/board-settings.test.ts` and `packages/editor-ui/test/board-properties-view.test.ts` prove the gate and its sentence |
| N3 stale/closed origin | Test 1, “N3” (closed origin during a pick); test 2 (draft identity); delayed-picker component proof above |
| N4 exit destination | Test 1, “N4”; a `.prg` destination disables Open with the command's reason, a missing `.brd` is refused by the host, and X 999 is refused by the destination's stored range |
| D8.1 three launches distinct | Test 3; Test board uses the chosen position and normal Run reports “Game from its start-up” |
| D8.2 save first, named failure | Test 3; the injected write failure names `journey.brd`, no player attaches, and the later run saves |
| D8.3 explicit party/start/seed, fixed snapshot | Test 3; the snapshot shows `(2, 3, layer 1)`, the party, seed 23 and a 64-hex board hash |
| D8.4 later edits do not mutate | Test 3; the live snapshot is unchanged by an edit, and the next run's board hash/manifest differ |
| D8.5/D8.6/D8.7 | The existing launch contract tests (`packages/editor-model/test/launch.test.ts`, `board-launch.test.ts`) and the run panel; this story adds the board-specific end-to-end case |
| Evidence at revision/fixtures/hosts | [evidence/30.7](evidence/30.7/): Chromium, `docs/spec/examples/game` + the authored journey fixture, 1280×720 light/dark/forced colours and 640×850 narrow, from the saved board's inspector |
| Desktop second host | `editor-tracer.spec.ts` “the connected board surface opens and edits a placement in the desktop editor” |

## Verification

- `TKR_BROWSER_SUITE=editor-web npx playwright test tools/browser/tests/editor-board-journey.spec.ts --workers=1` — 3
  passed, run twice (34.6 s and 33.2 s).
- `pnpm editor:build && pnpm editor:tracer` — 4 passed (11.5 s), including the desktop board journey.
- `pnpm typecheck` — clean, 8.0 s.
- `pnpm lint` — clean, 1 m 51 s (core dependency allowlist and ESLint).
- `node --test "packages/editor-model/test/board-*.test.ts"` — 345 passed, 2.6 s.
- `node --test "packages/editor-ui/test/board-*.test.ts"` — 171 passed, 3.3 s.
- `node tools/editor-ui-toolchain/command-check.mjs` and its 5 tests — 219 own-action controls in 38 files, unchanged.
- `pnpm command-docs:check` — build and RPGCode documentation check clean, 2.2 s.

## Negative controls

Each new evidence test was perturbed at its claimed behaviour, the spec was run, and it failed for that reason; the
source was restored and `git diff --exit-code` confirmed the restore before the green runs above.

| Test | Mutation | Result |
| --- | --- | --- |
| Journey (N1) | Remove the `.tem`/`.ene` item refusal in `boardReferenceDescriptor` | Test 1 red at the character-definition sentence |
| Journey (N4) | Disable the exit arrival bounds in `validateBoardExit` | Test 1 red at the range refusal |
| Focus/lifecycle | Make `setFocusedPane` keep `focusedPane = "primary"` | Test 2 red at the split pane's active marker |
| Board test (D8.2) | Skip `workspace.saveAll("before-run")` in the launcher | Test 3 red at the named save-failure alert |

The full spec was also run twice after the restores, both green.

## Out of scope

A second runner or launch coordinator, new providers, editor internals beyond the connected surface, VS Code runtime
automation (Phase 2, #2652), and any new format or runtime mechanic. The fixture uses the shipped example game and
authored bytes only.

## Checks executed (2026-12-10)

The commands and durations above were run in this change. The browser suite was run twice after the final source
restore; the desktop tracer and every gate listed passed at the final revision.

## Merge record

Implemented and delivered by PR #4991 (merge `32d812d5ff4875cbb9b2426eb3d422ff8d6b5279`), 2026-12-11; issue #2984 closed as completed. `gate` was green at `929a28198` with only the advisory `browser (editor-vscode)` leg red; unit (1–8), golden, golden-bun, script-dogfood, mobile, every desktop lane and `browser (editor-web)` passed. The browser journey (`tools/browser/tests/editor-board-journey.spec.ts`, 3 tests, green twice) proves C1–C9 and N1/N3/N4 plus the two-board focus, outline-focus, two-view and draft-identity clauses against saved bytes; `tools/desktop/editor-tracer.spec.ts` proves the same board on the desktop host. Four captures live in `evidence/30.7/` (light, dark, forced colours at 1280×720; narrow 640). Scope is browser + desktop per ADR 0049; the VS Code-only clause is recorded as unmet under its owning issue #2652, and the N2 version gate and the modal-picker race are component proofs, not blocked clauses.
