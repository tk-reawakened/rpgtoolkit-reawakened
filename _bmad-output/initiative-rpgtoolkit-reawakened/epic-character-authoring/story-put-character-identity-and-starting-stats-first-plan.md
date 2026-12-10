---
type: feature
title: "Put character identity and starting stats first"
ticket: 2
status: in-review
tracker_id: "#2963"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2963"
---

# Put character identity and starting stats first

## User outcome

An author sees who they are editing, sets the character's portrait and starting values, and can find advanced script bindings when needed.

## Scope and dependencies

CAP-15/CAP-18, T-50. Depends on 29.1 and delivered lifecycle 11.3 (#1701). This story completes the first-view fix for #2959 using the navigation foundation. Preserve 12.5's model, command, persistence and explicit-binding behavior.

## Acceptance criteria

1. The everyday first view presents the character name, profile preview/assignment and starting experience, health/max health, defense, fight, special-move power/max power and level in understandable groups. Use plain names with legacy abbreviations where helpful; distinguish current from maximum values.
2. Profile assignment supports the existing documented source kinds and shows a useful preview or an explicit missing/invalid state. Empty profile content explains the available assignment action. Replacing or cancelling does not change unrelated data.
3. The nine explicit script bindings live in an accessible Advanced section with clear labels and concise help. A display-name change never regenerates them. Any existing explicit default/reset action stays deliberate and undoable.
4. Identity and stats are accessible at the epic's target viewport/pane sizes without a preceding stance-grid scroll. Keyboard navigation and error associations remain usable. Changing sections and returning retains accepted edits and appropriate focus/context.
5. Invalid or incomplete numeric input produces an understandable field message and does not submit an unintended zero, clamp, or partial model change. Use the existing documented validation contract; do not invent new runtime limits in the view.
6. A fixture with nondefault bindings and unrelated legacy/residue fields survives editing, undo/redo, save/reopen and conflict reload with only intended values changed. Both supported profile assignment and its failure/cancel path are exercised.
7. Link the implementation PR to #2959 and close it only after the actual first-view and keyboard evidence satisfies its acceptance. Do not close it from the planning PR.

## Implementation boundaries

Character identity/stat presentation owns this story. The shared document is still authoritative and host save controls remain the ones supplied by the shell. Follow 29.1's `docs/` contract and ADR 0022; no local editable duplicate, host-specific feature or automatic binding rewrite.

## Verification

Focused component/model integration checks prove validation, explicit binding preservation and undo. A host walkthrough proves visible hierarchy and stored values after reopen. Include light/dark captures and a keyboard pass; carry forward any unresolved #2652 lifecycle limitation explicitly rather than claiming redesign fixes it.

## Sources

- `docs/editor-features.md`, T-50.
- `docs/spec/formats/character.md#layout`.
- `docs/adr/0022-shared-editor-authoring-contracts.md`, shared document/lifecycle contracts.
- #2959 evidence; existing character plan 12.5; 29.1 experience contract.

## Completion record

Delivered 2026-12-06 on `feat/2963-character-identity`. It is stacked on 29.1's `feat/2962-character-workspace` (PR #4813).

- **Contract first:** [docs/design/definition-authoring-workspace.md](../../../docs/design/definition-authoring-workspace.md#character-overview-in-detail-story-292-2963), section "Character Overview in detail". It covers the stat pairs, field errors and profile preview states.
- **AC1:** Identity (name plus help text), then starting stats in four labelled pairs with the current value before the maximum: Level and experience, Health, Special-move power, Combat. The labels keep their plain name with the abbreviation.
- **AC2:** the profile preview has explicit states: empty (explains the Choose actions), loading, shown (size), missing file (names the project path; the reference is kept) and unreadable (the reader's reason). A distinct "not a picture" state was dropped: under field 14 of the character layout, every non-tile reference is a picture path. Picker cancel and failure change nothing; a choice replaces only the profile reference.
- **AC3:** the nine bindings are in Advanced, with help saying renaming never changes them. No default or reset action exists to preserve.
- **AC4:** at 1280×720 the identity and all eight stats are visible (last stat bottom at 526 of 720px). A 370px pane has no horizontal overflow and no stance grid before the stats. A newly shown section now scrolls to its own top (found in review: Advanced opened mid-way down).
- **AC5:**
  - A refused stat or Progression number gets `aria-invalid` and a message linked by `aria-describedby`.
  - The typed text stays; nothing is submitted (no zero, clamp or partial change), and the message clears once the value is valid.
  - The ranges are the document's existing ones.
  - Move slots validate on Apply and are 29.4's (#2965).
- **AC6:** `packages/editor-ui/test/character-overview.test.ts` (5 tests). The round trip takes a character with nondefault bindings and 4 residue bytes, renames it, edits HP and a binding, then undoes, redoes, saves and reopens. The decoded file equals the original with exactly those three changes. The picker failure and replace paths are covered too. The existing conflict-reload and cancel tests still pass.
- **#2959 keyboard route:** the new `editor-web-host.spec.ts` test. It uses the keyboard only: name edit, Shift+Tab to the sections, ArrowDown to Appearance, ArrowUp back, Tab into the name, then a refused and corrected HP, Ctrl+S (verified by decoding the saved file), close and reopen.
- **Checks run:**
  - editor-ui and editor-model unit suites: 1942 passed; the slowest new test takes 340 ms.
  - Playwright: `editor-web-host.spec.ts` (all 28) and the `editor-author-to-export.spec.ts` character journey, 29 passed.
  - VS Code web: `TKR_VSCODE_SPRITE_PROOF=1` and `TKR_VSCODE_CREATOR_ACCEPTANCE_PROOF=1`.
  - eslint and the command gate.
- **Captures:** [evidence/29.2](evidence/29.2/). Browser host, Chromium, fixture `character_minor8.tem`: Overview in dark and light at 1280×720, a 370px pane, a field error, a missing profile, and Advanced.
- **#2959 status:** points 1, 2, 4 and 6 and the browser part of 5 are met. Point 3 (comparing stance assignments beside a preview) belongs to 29.3 (#2964). VS Code screen captures for point 5 are not recorded; the VS Code proofs pass, but they do not take screenshots. So #2959 stays open and this PR says Refs, not Fixes.
- **#2652 lifecycle:** this story changes no document lifecycle, so it does not claim to fix #2652.
