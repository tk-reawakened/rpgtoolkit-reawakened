---
title: 'Preserve same-tick script menu activations'
type: 'bugfix'
ticket: '11'
created: '2026-12-29'
status: 'in-review'
baseline_revision: 'added15c4b5b76f36ae49094ca9034a5222340f6'
route: 'oneshot'
route_source: 'auto'
risk: 'medium'
review: 'quick'
review_source: 'auto'
lenses_ran: []
review_loop_iteration: 0
context: []
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Multiple author-surface activations delivered in one tick overwrite one another before the script observes them.

**Approach:** Preserve activation claims in input order across successive script passes, including pointer, keyboard and controller input, while maintaining deterministic snapshots and input claim arbitration.

</frozen-after-approval>

## Implementation Notes

- `packages/core/src/engine/engine.ts` queues surplus claims and promotes one each input phase; queued input sequences remain claimed without hiding unrelated input.
- `packages/core/src/save/sections/ui.ts` and `snapshot.ts` persist and validate the queue in UI schema 11, migrating schema 10 with an empty queue. Existing input queues cannot represent pointer items without actions or retain their owner, item and selection without exposing synthetic keys to game scripts.
- `packages/core/test/engine.test.ts` exercises ordered pointer activations, repeated keyboard and controller confirms, unrelated keys, replay hashes and a queued snapshot. `save-migration.test.ts` covers migration and malformed queues.
- UI schema 11 changes canonical state hashes and save lengths. The battle-script, media-package, Epic 8, battle-save and Save/Load goldens were recorded through their owning single-case commands. Epic 8 changed only state hashes; Save/Load changed only state hashes and save length.
- The closing baseline and ledger remain unrecorded: its CLI runs every full 600-tick game at three batch sizes, with no scene selector. A full closing record is prohibited by the fast-check instruction; do not merge until its owner runs and reviews `pnpm closing:record` and verifies `pnpm closing`.
- Independent review found that a queued index could reach a replacement menu, mixed gamepad and pointer input could be reordered, promoted claims could leak through `Get()`, and restore accepted nonpositive claim sequences. The implementation now remaps claims by item identity or discards them on surface replacement, drains controller batches before other inputs, reserves promoted claims, and rejects invalid sequences. Regression tests reproduce all four failures and exercise a real save/load continuation.
- A follow-up review found pre-tick host observations could combine controller batches across a host-features event. Once a controller snapshot is staged, later non-controller observations are deferred to the input phase so batches drain in order; focus loss also flushes a staged batch. Tests cover one-call and split zero-tick deliveries and focus loss.

## Verification

- Focused author-surface, migration, replay and related tests passed; core test TypeScript compilation passed.
- Battle-script, media-package, battle-save and Epic 8 baseline checks passed after deliberate recording. `node tools/fixtures/saveload/record.mjs --check` passed after recording.
- The focused review regressions and adjacent surface/controller tests pass, as does core test TypeScript compilation. Closing and full headless golden baselines remain outstanding; the parent will arrange a fresh independent review.
