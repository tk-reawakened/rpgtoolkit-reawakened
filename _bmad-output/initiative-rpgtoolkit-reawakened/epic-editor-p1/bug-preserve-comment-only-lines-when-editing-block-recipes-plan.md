---
title: 'Preserve comment-only lines when editing block recipes'
type: 'bugfix'
ticket: '213'
created: '2026-12-14'
status: 'built'
baseline_revision: 'ff3f10d5bbb34e6e0658541516ace55783f7570c'
route: 'oneshot'
route_source: 'auto'
risk: 'medium'
review: 'quick'
review_source: 'pinned'
lenses_ran: ['quick']
review_loop_iteration: 0
context: []
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Editing a recipe property rewrites its YAML node and can discard comment-only lines that the user did not edit. This silently loses authored context from a saved artwork source.

**Approach:** Preserve comment-only lines within a block recipe when changing another recipe property. Keep current recipe validation, undoable source edit, and document wire shape unchanged.

</frozen-after-approval>

## Implementation Notes

Oneshot is appropriate because this is a focused native-data source-preservation bug with focused regression coverage, no API or wire-format change, and no editor-host behavior change. Reuse the existing source-aware recipe writer and test fixtures; preserve unmodified source text rather than normalizing the whole YAML document.

- `packages/native-data/src/artwork-source.ts` now recursively splices changed recipe leaves when the parsed structure is stable, leaving comments on unchanged nodes outside the edits. Non-recipe replacements keep their existing path.
- `packages/native-data/test/artwork-source.test.ts` covers recipe leaf edits, flow and block sequence appends/removals, implicit null values, inline and standalone comments, and LF/CRLF input.
- `tools/browser/tests/editor-artwork.spec.ts` deletes a block recipe input through the editor, saves and reopens, verifies the YAML note remains, and confirms the rendered pixels.
- Perturbation proof: the focused regression fails when recipe edits revert to wholesale node replacement, and passes with the preserving splice logic restored.
- The first quick review found a P2 path where an unlocatable nested YAML node could produce no splices and still report success. Recipe splicing now propagates that condition to the existing edit-error result; quick re-review confirmed closure and found no other issues.
- Follow-up independent review of PR commit `962932e5e380d7c87a20cfc44bd9283628bc12ea` found live gaps: replacing an implicit-null `recolour:` value needed a separator; changed flow-coordinate scalars could receive an invalid inserted newline when authored whitespace preceded `,` or `]`; appending flow recolours and block inputs reserialized away existing comments. Rebased against `origin/main` `ff3f10d5bbb34e6e0658541516ace55783f7570c`; no intervening main change addressed these findings. Fixed by inserting a separator for zero-width nulls, adding new sequence entries without reserializing existing entries, and adding a newline after a replaced node only when its source range already consumes one. Regressions cover inline comments, both whitespace forms, and comment-preserving appends. Reviewer correction confirmed block collections and `|-` values must keep their consumed newline.
- Supplemental review identified a shorter block `inputs` sequence that discarded a comment before an unchanged middle input, and append positions that could collide with bare-null edits or land after sibling indentation. Fixed tail removals by splicing only the removed item lines, and append insertion by locating the physical next-line boundary before sibling indentation. Regression coverage includes deleting the final input while retaining the middle note, appending after inline and standalone trailing comments, and simultaneous bare-`recolour:` population plus append with LF and CRLF. The browser test now proves the comment survives save and reopen.

## Verification

**Commands and results:**
- `pnpm exec node --test packages/native-data/test/artwork-source.test.ts` -- passed, 40/40.
- `pnpm exec tsc -b packages/native-data/tsconfig.json packages/editor-model/tsconfig.json packages/editor-ui/tsconfig.json packages/host-web/tsconfig.json packages/platform-services/tsconfig.json` -- passed.
- `pnpm --filter @tk-reawakened/native-data run typecheck:tests` and `pnpm exec tsc -p tools/browser/tsconfig.tests.json` -- passed.
- `pnpm exec eslint packages/native-data/src/artwork-source.ts packages/native-data/test/artwork-source.test.ts tools/browser/tests/editor-artwork.spec.ts` -- passed.
- `pnpm browser:build` and `pnpm exec playwright test tools/browser/tests/editor-artwork.spec.ts --grep "browser native kitbash recipe saves"` -- passed, 1/1.
- Perturbation: the focused regression failed when the recipe-specific splice branch was removed (comment assertion false), then passed after restoring it.
