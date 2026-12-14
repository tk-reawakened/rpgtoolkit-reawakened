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

Oneshot is appropriate because this is a focused native-data source-preservation bug with one regression test, no API or wire-format change, and no editor-host changes. Reuse the existing source-aware recipe writer and test fixture; preserve unmodified source text rather than normalizing the whole YAML document.

- `packages/native-data/src/artwork-source.ts` now recursively splices changed recipe leaves when the parsed structure is stable, leaving comments on unchanged nodes outside the edits. Non-recipe replacements keep their existing path.
- `packages/native-data/test/artwork-source.test.ts` covers changing an input offset while preserving a comment-only line and validating the resulting recipe.
- Perturbation proof: the focused regression fails when recipe edits revert to wholesale node replacement, and passes with the preserving splice logic restored.
- The first quick review found a P2 path where an unlocatable nested YAML node could produce no splices and still report success. Recipe splicing now propagates that condition to the existing edit-error result; quick re-review confirmed closure and found no other issues.

## Verification

**Commands and results:**
- `pnpm exec node --test packages/native-data/test/artwork-source.test.ts` -- passed, 30/30.
- `pnpm --filter @tk-reawakened/native-data run typecheck:tests` -- passed.
- `pnpm exec eslint packages/native-data/src/artwork-source.ts packages/native-data/test/artwork-source.test.ts` -- passed.
- Perturbation: the focused regression failed when the recipe-specific splice branch was removed (comment assertion false), then passed after restoring it.
