---
title: 'Keep walking animation continuous across step boundaries'
type: bugfix
ticket: 69
created: 2026-12-02
status: built
baseline_revision: 5cd9756c83fbb1fa0e131f769650c034b858fdbb
route: oneshot
route_source: auto
risk: medium
review: quick
review_source: pinned
lenses_ran: [runtime-correctness, oracle-and-test-quality]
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
- Run the actual browser player with the fetched demo package, hold a direction, and inspect its displayed walking poses. Record the fixture and the limit that the owner's original session was not attached.

## Results

- 104 focused tests passed; core test typecheck and focused ESLint passed. New boundary cases finish in milliseconds.
- Six in-memory perturbations produced the expected assertion failures: original step reset, stationary deferred completion, same-tick placement, immediate fallback idle, blocked idle restart and stale oracle timing.
- Two independent reviews completed with no remaining findings after corrections. Candidate defects are tracked in #3916, #3917, #3918 and #3919 and fixed by this change.
- Real browser player, rebuilt from final sources, entered the fetched demo's `boards/start.brd` through its normal menu. Holding Right displayed distinct walking poses while x advanced through 221, 241, 253 and 269; release settled at x=277 and remained there. No runtime diagnostics. The owner's original session was not attached.
- Reduced before/after gameplay measurements and machine details are in `tools/perf/README.md`; the short samples support no performance claim. Added work is constant scalar comparisons and assignments, without extra allocations or serialized state.
