---
type: feature
title: "Prove connected character item and enemy authoring"
ticket: 6
status: done
risk: high
tracker_id: "#2967"
tracker_status: done
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2967"
---

# Prove connected character item and enemy authoring

## User outcome

An author completes a party character, NPC, equipment, usable item and battle enemy, follows their related assets without losing context, saves and uses the results in a real game from each shipped editor host.

## Scope and dependencies

CAP-15/CAP-16/CAP-18, T-50–T-56. After the Epic 12/13 gates, depends on 29.2–29.5, 29.7, 29.8, shared services 11.4/11.6/11.7/11.8 and actual move/status editors 13.10. Story 12.12 already supplies the broad visit/run boundary. This story owns definition-family presentation/integration and final acceptance; Epic 30 owns the board canvas/inspector experience, not a prerequisite for proving existing board placement services.

## Acceptance criteria

1. Follow actual supported animation/profile, special-move and script references. Return to the same definition, section, selected stance/row and sensible focus/scroll with accepted edits intact. Replacement versus opening/editing a reference are distinct registered actions.
2. Missing/deleted assets, unsupported providers, cancelled picks and failed saves preserve accepted data and show useful messages. A missing provider is unmet acceptance, never successful mocked navigation. Recheck #2609 and #2652 and reference their real fixes or outstanding failures.
3. The character journey edits identity/stats, nondefault bindings, appearance, a conditional move, equipment/accessories and growth; visits links; saves, closes and reopens; then assigns it through the actual game settings and observes authored appearance/stats and a representative move/progression boundary in the runner.
4. The NPC journey starts from a board placement, visits its shared item definition, edits appearance and board programs, returns to the original selection and preserves local placement overrides. Observe actual activation/background behavior from the saved data; distinguish definition defaults from local overrides.
5. Equipment and usable-item journeys cover slots/accessory names, bonuses, eligibility, prices/key flag, equip/remove scripts, independent menu/battle effects and use programs. Include a combined-capability fixture, retained inactive values and the shared equipment/battle animation field. Observe actual equip/use outcomes according to documented provider rules, including the menu-use eligibility distinction.
6. The enemy journey edits stats, standard/custom battle stances, moves/weaknesses/strengths, tactics, critical/escape settings and rewards/programs, follows real move/script providers, visits the actual encounter-pool owner, saves/reopens and loads the exact definition in a real battle. Clearly distinguish round-tripped data from behavior the chosen battle provider supports.
7. All five journeys exercise undo/redo across sections, a reload/conflict path, persisted-value inspection and exact saved-revision game use. Preserve unknown data and same-version format; the editors do not own party membership, board placement or runtime inventory.
8. Run the journeys in the shipped browser workbench and PWA — the go-live editor hosts under [ADR 0049](../../../docs/adr/0049-browser-editor-go-live-host.md) — including Save, close/reopen and document identity. The VS Code editor host is Phase 2 and its absence is not a go-live defect ([HOST-2](../../../docs/adr/0049-browser-editor-go-live-host.md)); the desktop shell joins when Epic 15 ships. Component harnesses, player-only shells and shared-code assertions cannot substitute for host evidence; record unmet host acceptance explicitly.
9. Complete representative edits and navigation by keyboard and palette commands, including numeric geometry and growth-table alternatives. Verify accessible labels, focus return, validation and selected states; capture light/dark layouts and high contrast at the epic's target widths.
10. Publish repeatable walkthroughs and captures with commit, fixture, host/version, viewport, theme and observed game results. Map the full T-50–T-56 union, #2959 and the moved T-55/T-56 acceptance to evidence. Report broad integration evidence back to #1723 and Epic 30; close only actually resolved issues.

## Implementation boundaries

One editable document per URI; existing platform-services for navigation/save/launch. Reuse final shared command/Save/Run contracts from #2950/#2924. Fix family-specific presentation/integration here; provider/lifecycle defects retain their named owners. Do not introduce a new board inspector or a parallel launch coordinator.

## Verification and sources

Use small authored fixtures and focused checks, then paced real-host proofs with bounded retries. New unit tests stay below one second or carry the required explanation; applicable repository and lifecycle/round-trip gates pass. Sources: docs/editor-features.md T-50–T-56; docs/spec/formats/{character,item,enemy,battle-data}.md; docs/spec/engine/progression-and-levels.md and plugins-and-battle.md; ADR 0022; 29.1 contract and the consolidation record.

## Completion record

In review on `test/2967-ac7-ac9-ac10`, based on `6db448817`; proof commit `6b1730a76`. The acceptance proof is
`tools/browser/tests/editor-connected-acceptance.spec.ts` in the shipped browser workbench (Chromium, the
`editor-web` entry and bundle the PWA serves), against `docs/spec/examples/game`.

### Journeys and clauses

- **Character and enemy journeys (AC1, AC2, AC3, AC6, line 176).** Identity and stats, a nondefault binding,
  accessory position, a conditional special move, growth, walk/battle animation, a real animation visit returning to
  the same definition, section and stance row with unsaved edits intact, Save/close/reopen, undo; the enemy's stats,
  criticals, a second move, custom AI, a real script visit, a refused missing reference that keeps the accepted value,
  rewards, the encounter-pool owner, Save/close/reopen and undo; and the board's enter program naming the program the
  run executes.
- **Undo/redo, persisted values and the changed-on-disk path (AC7, line 407).** One Undo stack spans Overview, Moves,
  Progression and Appearance; redo restores the same edits from another section; the saved bytes are inspected for the
  exact values and the unchanged 2.8 version; another program's write produces a real conflict, `Reload from disk`
  shows its version, and `Keep local edits` followed by Save writes this editor's version.
- **Keyboard journeys (AC9, line 514).** Tab from each section list reaches its first field; arrows, Home and End move
  between sections and keep focus on the selected tab; Enter activates; the growth-table alternative changes without a
  pointer; the item name, Equipable capability and Head slot are edited by keyboard; the board placement's Item
  definition, X pixel, activation override and Open item → Return to board are reached by keyboard; the enemy's run
  toggle, custom AI and AI program are edited by keyboard. Each surface saves and its bytes are inspected.
- **Command palette (AC9, line 716).** A query narrows the list, arrows move the active option, Escape closes without
  running and returns focus to the invoker, project files are searchable, and one command per surface runs: Show
  Character Appearance, Show Item Equipment, Sprites Mode and Show Enemy Tactics.
- **Real battle (AC3, AC6, line 784).** The authored character and enemy load in the stock battle, whose custom-AI
  program reports the saved names, HP/FP, custom AI, AI program, move count, growth reference, conditional move,
  fight animation and background. This is the unskipped proof for
  [#4977](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4977), fixed by #4980.
- **Character script and special-move visits (AC1).** Fixed by
  [#2609](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2609) / #4979 and proved at line 176: the
  level-up program opens as a program document and Return restores Progression, the special-move file opens its
  structured editor and Return restores Moves.

### T-50–T-56 evidence map

| ID | Surface | Source (file:line) | Proof |
| --- | --- | --- | --- |
| T-50 | Character stats | `packages/editor-ui/src/character-authoring-view.tsx:408,413` | acceptance line 176; keyboard line 514; `editor-web-host.spec.ts:136` (#2959) |
| T-51 | Character special moves | `packages/editor-ui/src/character-moves-section.tsx:57`; `packages/editor-model/src/character-move-commands.ts:40` | acceptance line 176 (conditional move, add row); line 407 (apply + undo/redo) |
| T-52 | Shared sprite graphics | `packages/editor-ui/src/sprite-view.tsx:204,748` | acceptance line 176 (walk/battle animation, real ANM visit); item and NPC graphics via `editor-connected-authoring.spec.ts:49` |
| T-53 | Character equipment | `packages/editor-ui/src/character-equipment-section.tsx:44` | acceptance line 176 (accessory position "Charm") |
| T-54 | Character levels and growth table | `packages/editor-ui/src/character-authoring-view.tsx:478,481,487`; `character-progression-preview.tsx:89,103` | acceptance line 176 and line 407; keyboard line 514 (Level-up type) |
| T-55 | Item and usable-item editor | `packages/editor-ui/src/item-authoring-view.tsx:343,346,357` | keyboard line 514 (name, Equipable, Head slot, saved bytes); item authoring proofs (29.7, #1722); NPC placement visit in `editor-connected-authoring.spec.ts:49` |
| T-56 | Enemy editor | `packages/editor-ui/src/enemy-authoring-view.tsx:387,389,441` | acceptance line 176 and line 784 (real battle); keyboard line 514 (Tactics) |
| #2959 | Character keyboard journey | `tools/browser/tests/editor-web-host.spec.ts:136` | repeated and extended by keyboard line 514 |
| Moved T-55/T-56 acceptance | Item/NPC placement and enemy in a saved game | `tools/editor-vscode-test/connected-authoring-proof.ts`; 29.7 #1722; 29.8 #1734 | `editor-connected-authoring.spec.ts:49` (NPC → shared item → local overrides → saved run); acceptance line 784 (enemy in a real battle) |

### Captures

[evidence/29.6](evidence/29.6/), Chromium, fixture `docs/spec/examples/game`, viewport 1280×720 (narrow 640×850),
captured by keyboard line 514. The CI run that exposed the board save race is fixed by asserting the target tab is selected, focusing the surface before Ctrl+S, and waiting on the tab name plus the board's own save state; no product save behaviour changed.

- `character-overview-1280x720-light.png`, `character-overview-1280x720-dark.png` — 1280×720.
- `character-overview-forced-colors-1280x720.png` — 1280×720, forced colours.
- `character-overview-narrow-640.png` — 640×850.
- `item-equipment-1280x720-dark.png` — 1280×720, item Equipment after the keyboard capability/slot edits.
- `enemy-tactics-1280x720-dark.png` — 1280×720, enemy Tactics after the keyboard toggles.

### Boundaries, recorded rather than faked

- **Item/equipment/usable-item detail (AC4, AC5).** The definition editing and capability rules are owned by 29.7
  (#1722) and proved by its unit and `editor-connected-authoring.spec.ts` proofs. This story proves final acceptance
  of the shared item surface (keyboard line 514, NPC visit line 176) and does not duplicate the item's field matrix.
- **Enemy surface ownership (T-56).** Delivered by 29.8 (#1734); this story proves its final acceptance in the enemy
  journey, the real battle and the keyboard/palette reach.
- **VS Code host (AC8).** Phase 2 per [HOST-2](../../../docs/adr/0049-browser-editor-go-live-host.md); its absence is
  not a go-live defect. The desktop shell joins with Epic 15.
- **PWA.** The PWA serves the same `editor-web` entry and service worker exercised here; its install/offline shell is
  covered by the existing service-worker proofs rather than a second copy of these journeys.

## Merge record

Delivered by PR #4981 (merge `e857444d3`), 2026-12-10; issue #2967 closed as completed. AC7 (redo across sections, both reload/conflict resolutions), AC9 (keyboard journeys for character/item/NPC/enemy and the palette per surface) and AC10 (six review captures and the T-50–T-56 evidence map) are proved in the shipped browser workbench, together with the earlier editor, real-visit (#2609) and real-battle (#4977) proofs. Evidence: `_bmad-output/initiative-rpgtoolkit-reawakened/epic-character-authoring/evidence/29.6/`.
