---
title: 'Keep walking animation continuous across step boundaries'
type: bugfix
ticket: 69
created: 2026-12-02
status: in-progress
baseline_revision: 5cd9756c83fbb1fa0e131f769650c034b858fdbb
route: oneshot
route_source: auto
risk: medium
review: quick
review_source: pinned
lenses_ran: []
context:
  - docs/guardrails.md
  - docs/spec/engine/movement-and-collision.md
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

Fix #3914: holding a direction must animate the character continuously across tile and pixel step boundaries. Keep movement distances, collision behavior, script wait completion and the save format unchanged. A successful displacement on the final tick of a step still contributes elapsed time to the walk animation, without pretending the movement queue remains active. Genuine stopping returns to the standing pose on the next stationary tick; blocking returns to standing without accumulating walking time. Turning selects the correct clip and idle begins after the configured stationary interval.

Acceptance: drive input, movement and animation together in modes 0, 1 and 2; assert the exact walk frame clock and drawn frame across repeated steps, release, turning and blocked movement. Existing animation, held-input and real-engine artwork checks must pass. Preserve stance completion and release behavior.

</frozen-after-approval>

## Implementation Notes

Oneshot: a localized presentation predicate plus focused boundary tests and the independent fixture oracle. Medium risk because presentation reads the movement state used by scripts. The original checkout's duplicate tracker_id for #1751 was removed without disturbing other edits; its full ticket-store validation passed. Work continues from current origin/main in an isolated worktree.

Clarify the final-displacement tick in E-21 before implementing it. Regenerate animation fixture expectations deliberately: the final displacement is animated and the stationary idle delay starts one tick later. No movement positions, queues, completion events or collision rules should change.

## Verification

- `node --test packages/core/test/sprites-animation.test.ts packages/core/test/held-key-movement.test.ts packages/core/test/sprite-artwork.test.ts`
- `node --test tools/fixtures/test/movement.test.mjs`
- Focused lint and core test typechecking.
- Ticket-store validation and issue preflight with stock agreement.
- A temporary rendered authored walk proof if an actual game surface is unavailable.
