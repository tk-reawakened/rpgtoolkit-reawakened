---
type: bugfix
ticket: "109"
created: 2026-12-14
status: built
baseline_revision: 8fbae01f3cfc3440d0e50b31fab55e47dbcc4eda
route: oneshot
route_source: auto
risk: low
review: quick
review_source: pinned
lenses_ran: []
context:
  - AGENTS.md
  - docs/guardrails.md
  - docs/design/basic-demo/starter-contract.md
  - docs/spec/formats/character.md
---

# Publish starter special moves in the people-creatures pack

## Intent

The installable `people-creatures` 1.0.0 pack omits the four authored `.spc` files and the generated Courier `.tem` loses its slot-1 move binding, even though the media source manifest and action proof record the data. Add the existing special-move assets through the family-pack build/package/publish path, preserve the Courier template's special-move slots, map the assets to the existing `procedural-special-moves` provenance source, and publish a bumped pack version from a fresh staging directory.

This plan covers only P2 #4870. The four P3 follow-ups are now independent leaf tickets: [#5148](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5148), [#5149](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5149), [#5150](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5150), and [#5151](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5151). They are not implementation prerequisites.

## Implementation Notes

- Keep the change in the existing family-pack pipeline. Do not change core battle behavior, the archive's file format, or the special-move authoring contract.
- Use the existing authored data and provenance declaration; do not consult legacy source.
- The builder now includes the four `.spc` files and preserves the Courier template's `specialMoves`, `specialMoveCategory` and `hasSpecialMoves`; the pack declares the existing `procedural-special-moves` source, has exact per-file lineage, and is version 1.0.1.

## Verification

- `node media/basic-demo/workbench/people-creatures/test-publish-idempotent.mjs` passed: publication is deterministic (`59f0d2a6…` on both runs), the manifest parses and matches the shipped manifest, concurrent publication is valid, all four `.spc` files match their source bytes and provenance, and Courier retains slot 1 plus menu metadata.
- `node --test packages/core/test/starter-people-creatures.test.ts packages/editor-model/test/content-pack.test.ts packages/editor-model/test/new-project.test.ts` passed 68/68.
- `node tools/content/generate.mjs --check` passed (`content:generate ok`); `pnpm exec eslint` on all four changed packaging scripts exited 0.
- `pnpm bmad:tickets:test` passed; `resolve_issue.py --validate-store` passed with 1,059 tracker ids and 581 plans; `resolve_issue.py "#4870" --check-stock` resolved backlog/109 and its in-progress plan.
- Required PR CI remains the full integration gate; do not substitute a full local lint/test sweep for the focused checks above.

## Plan Change Log

- 2026-12-14: Narrowed the original P2/P3 follow-up to the P2 installable-pack defect; split the four independent P3 goals into correctly parented Epic 28/33 tickets.

## Review Triage Log
