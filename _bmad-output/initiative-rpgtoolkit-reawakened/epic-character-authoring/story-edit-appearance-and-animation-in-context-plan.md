---
type: feature
title: "Edit appearance and animation in context"
ticket: 3
status: done
risk: medium
tracker_id: "#2964"
tracker_status: done
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2964"
---

# Edit appearance and animation in context

## User outcome

An author selects a stance, sees its animation beside assignment/playback controls and edits supported timing or collision/interaction shapes in that context.

## Scope and dependencies

CAP-15/CAP-16/CAP-18, T-52 and the T-56 graphics subset. After the Epic 12/13 gates, depends on 29.1 and delivered sprite provider 12.4 (#1715). Own reusable presentation and existing character/item integration. Story 29.8 owns the real enemy adapter and its persistence proof, avoiding a circular dependency.

## Acceptance criteria

1. A readable stance list and selected detail replace scanning every path. Preserve eight walk and eight idle directions, character battle stances and custom stances for the supported character/item formats. Enemy presentation supports only its documented standard/custom battle stances; it never invents walk/idle, timing or polygons.
2. Selected animation previews beside its assignment and playback controls. Explain source type, missing files and decode failures. Selection/playback is view state, does not dirty data and uses the existing faithful preview/composition behavior.
3. Preserve the existing filename assignment wizard for supported directional data, showing affected assignments before apply. Cancel keeps originals. Custom stance create/rename/delete preserves constraints, slot identity and undo; no unrequested normalization.
4. Supported movement timing names seconds per step and idle-delay seconds using the existing documented editor contract. Collision and activation remain distinct with a bottom-center origin; drawing/moving points and the numeric table edit the same sprite-wide pair. Default shapes/import remain available. Do not add these fields to enemy data.
5. Stance changes retain the appropriate shared shape/timing context. Drawing, numeric editing, source replacement, undo/redo and save/reopen agree. Keyboard users can complete assignment and numeric geometry.
6. Real character and item documents prove independent edits and no character-only battle controls on items. An authored enemy-shaped contract fixture proves the reusable standard/custom stance subset without pretending the enemy document provider exists; real enemy integration is required in 29.8 and final acceptance 29.6.
7. Every user-triggered selection, preview, assignment, wizard and geometry action uses a registered command and palette entry, with buttons/menus/shortcuts dispatching the same behavior.
8. Light/dark, high-contrast and narrow-pane evidence shows selected previews and controls together. Mark fixture-only enemy evidence clearly until 29.8 delivers the actual document.

## Implementation boundaries

Keep edit commands in the existing model and I/O behind platform-services. No new animation engine, art editor, independent collision policy or new runtime data. Preserve same-version residue. Real source editing uses shared navigation; owning providers remain separate.

## Verification and sources

Prove view/data separation, cancellation, point-table/drawing agreement, undo and persistence with small authored fixtures. Run the real character/item workflow; reuse faithful pixel checks without unrelated golden changes. Sources: docs/editor-features.md T-52/T-56; docs/spec/formats/{character,item,enemy}.md; ADR 0022/0031; 29.1's docs/ contract and the registered-command owner rule.

## Completion record

Not implemented. Record shared-component evidence, real character/item regressions, fixture limitations and executed checks.

## Implementation contract

The implementable experience contract is [docs/design/definition-authoring-workspace.md](../../../docs/design/definition-authoring-workspace.md#character-appearance-in-detail-story-293-2964), with T-52 in [docs/editor-features.md](../../../docs/editor-features.md). This section records what the code change adds; it does not replace those sources.

### Files

- `packages/editor-model/src/sprite-appearance.ts` — pure stance enumeration for character, item and the enemy-shaped contract; default selection; animation source naming; walk-assignment plan; version-support predicates. No DOM, timers or file reads.
- `packages/editor-model/src/sprite-appearance-commands.ts` — `defineCommands` sets for stance selection, preview playback, the assignment wizard, custom-stance create/rename/delete, polygon choice, points, presets and import. Each description states the plain result first, then the exact edit or view change.
- `packages/editor-ui/src/sprite-view.tsx` — the Appearance section becomes a stance list plus the selected stance's group detail, with the selected stance highlighted and previewed. It keeps the existing document commands, drafts, custom-stance identity tracking, undo observations, pending-edit accounting and faithful preview decoders.
- CSS in `packages/editor-ui/src/tileset-browser.css` — two-pane list/detail at wide widths, stacked at narrow widths, using existing `--tkr-*` roles.

### Model and view state

Stance IDs are stable strings built from group and slot (`walk:0`, `idle:3`, `battle:1`, `custom:<key>`), and the custom key is the existing per-slot identity, not the array index, so undo/redo keeps the selection on the same stance. Selection, playback, frame and the open wizard are component state; none is part of `SpriteDocumentSnapshot`, `SpriteCommand` or the file. The document's edit commands remain `set-sprite-animation`, `add-custom-stance`, `rename-custom-stance`, `delete-custom-stance`, `set-sprite-timing` and `set-sprite-bases`.

Enemy shape is a contract only: `stanceGroups({ actorType: "enemy", ... })` returns the five documented battle stances plus custom stances, and no walk, idle, timing or polygon capability. Its unit test uses an authored fixture object and is named fixture-only; 29.8 owns the real `.ene` document and persistence.

### Explicitly left for 29.4 (#2965)

Move slots, unlock rules, body slots, accessory names, equipment editing and any comparison view of moves or equipment. 29.3 does not alter the Moves or Equipment sections, their edit commands or their tests.

## Merge record

Delivered by PR #4967 (merge `141ac61b`), 2026-12-10; issue #2964 closed as completed. All required checks are green (`gate`, `unit (7)`, `browser (editor-web/player/closing)`, the rest). The Appearance section now presents stance selection, assignment and preview together in reusable controls, with timing and geometry only for formats that support them. #2965 (29.4 moves and equipment) remains open and is explicitly left for its own story.
