---
title: 'Bring the browser character workspace in line with the connected editor'
type: 'bugfix'
ticket: 120
created: '2026-12-14'
status: 'in-progress'
baseline_revision: 'b2367fcf7ec02c4e8254780d299fc8a5ac0171be'
route: 'full'
route_source: 'auto'
risk: 'medium'
review: ''
review_source: ''
lenses_ran: []
review_loop_iteration: 0
context: []
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The browser character editor has the six authoring sections, but a small header, narrow forms, buried animation preview and unrelated Tileset Browser leave it far from the connected-editor concept (#5191).

**Approach:** Give the character a prominent identity header, Game-settings-style vertical navigation, roomy section-specific groups and a contextual right inspector. Appearance centers the selected animation, with Walk, Idle, Battle and Custom stance choices and selected-stance actions.

## Boundaries & Constraints

**Always:** Preserve all six sections, controls, drafts across navigation, linked-resource actions, one document/undo/save lifecycle, keyboard access, validation, read-only/conflict notices and file-version gates. Follow G1–G7 and ADR 0038; new actions use commands. Bind the character inspector to its mounted document/view and existing focused-pane chrome lifecycle: primary ↔ split, linked visit/return, close/reopen, and board ↔ character. Keep SpriteView drafts, selected stance/frame/base and playback per view; do not singleton, remount, or retain stale command captures.

**Never:** Change formats, engine behavior, VS Code, item/enemy/board behavior, the board inspector dock, or movement timing commit semantics (#5019). Keep host-web limited to chrome/mount; author inspector UI and commands in editor-ui/editor-model. The mockup is guidance, not a source of unsupported fields or assets.

| Scenario | Input / State | Expected Behavior | Error Handling |
|---|---|---|---|
| Stance selection | Walk, Idle, Battle, Custom; missing assignment or unsupported legacy group | Selected row, preview and assignment refer to the same stance; list reports assignment | Honest empty/missing/unsupported state; disabled unsupported writes |
| Inspector layout | Primary/split focus, linked visit/return, close/reopen, board ↔ character; narrow pane | Inspector/actions target the focused character view; per-view drafts/selection/playback survive; board inspector remains unchanged | No stale command capture, action on another document, lost draft or overflow |

</frozen-after-approval>

## Code Map

- `packages/editor-ui/src/definition-workspace.tsx`: `CharacterWorkspace` owns sections and mounted panels; reuse `DefinitionHeader`, notices and tab commands. `game-settings-form.tsx` is the navigation reference.
- `packages/editor-ui/src/character-authoring-view.tsx`: existing field, draft, edit and picker logic; existing `character-moves-section.tsx`, `character-equipment-section.tsx`, `character-progression-preview.tsx` keep their behavior.
- `packages/editor-ui/src/sprite-view.tsx`: shared `SpriteView`, stance drafts, `useAnimationFrames`, command handlers and both base editors. Keep normal item/enemy presentation.
- `packages/editor-ui/src/shell.tsx`: active browser path follows primary/split focus; character view owns its inspector inside the mounted view. Board-specific dock stays board-owned.

## Tasks & Acceptance

**Execution:**
- [ ] `definition-workspace.tsx`, `tileset-browser.css` — emphasize live name, portrait when present and definition path; retain the six section commands, focus and responsive navigation.
- [ ] `character-authoring-view.tsx`, `tileset-browser.css` — Overview groups identity/portrait and paired stats; Moves leads with slot/unlock summaries and keeps the complete edit detail; Equipment pairs body slots and all ten accessories; Progression groups thresholds, growth and program alongside chart/table; Advanced grids all nine bindings.
- [ ] `sprite-view.tsx`, `packages/editor-model/src/sprite-appearance-commands.ts`, `definition-workspace.tsx`, `tileset-browser.css` — show one stance family/list and a substantial pixel-sharp preview with playback/stepping. Put assignment, choose/open, custom edit actions and independent collision/activation panels in the character inspector; keep wizard, timing, base presets/import/points, save and conflict actions. Preserve drafts and active stance per view; keep inspector in the existing mounted character view, with Appearance controls in it and section-appropriate summary elsewhere. Do not singleton/remount SpriteView on section/focus transitions.
- [ ] `shell.tsx` — suppress the Tileset Browser only when the focused browser view owns a character inspector; keep board dock untouched. Host-web continues to own mount/focus lifecycle; no new host routing.
- [ ] `tools/browser/tests/editor-web-host.spec.ts` — regress character ↔ board and primary ↔ split focus, linked visit/return, close/reopen, save/readback to prove actions hit the correct document; cover per-view animation selection/playback/base drafts and preserve existing proofs.
@@:after @:find
## Plan Change Log

- 2026-12-14 — Added the owner-approved focused-view lifecycle requirement: keep the inspector inside its mounted character editor; existing shell focus determines which shelf context is shown. This avoids stale routing/captured commands and leaves board dock untouched.

**Acceptance Criteria:**
- Given a browser character, when navigating any section by keyboard, pointer or palette, then the prominent identity and navigation remain, and related controls, lists and previews fit the available space.
- Given an Appearance stance, when changing family, selecting a row, choosing/opening its animation or editing either base, then preview/assignment follow selection and the other base stays unchanged; switching section, focus or visiting a linked file does not lose per-view selection, frame, playback or drafts.
- Given supported character data, when editing, undoing, saving, closing and reopening, then actual stored values and errors obey the existing document/version rules.
- Given the live editor and interactive Mira Vale concept, when walking all six sections, then review evidence records parity and deliberate departures (vertical navigation, inline narrow inspector, complete real controls).

## Implementation Notes

## Plan Change Log

## Review Triage Log

## Verification

- Run `pnpm exec tsc -b packages/host-web && node --test packages/editor-ui/test/{definition-workspace,character-authoring-view,character-overview,sprite-appearance-view,shell,settings-view}.test.ts` — focused UI build and proofs.
- Run `TKR_BROWSER_SUITE=editor-web PLAYWRIGHT_PORT=45292 pnpm exec playwright test editor-web-host.spec.ts --grep 'character' --workers=1` — character proofs, including keyboard, readback and contextual routing.
- Browser walk with the authored Ada project: all sections at wide/narrow widths; switch primary/split character and board focus, linked visit/return, close/reopen; assert inspector actions target the focused document and save/read back the right file. Check stance families, playback and drafts across navigation; links, missing animation, both polygons, undo/save/reopen. Compare screenshots with the connected mockup and Game settings; record unsupported-version behavior with existing tests.
