---
title: "Stock battle panel shows long-name marker"
type: bugfix
ticket: bug-stock-battle-name-clipping
created: 2026-12-14
status: in-progress
baseline_revision: a99d9c608cd37c3509a94773e591c5a4648ab1bd
route: oneshot
route_source: pinned
risk: low
review: quick
review_source: pinned
lenses_ran: []
review_loop_iteration: 0
context:
  - "{project-root}/docs/guardrails.md"
  - "{project-root}/docs/spec/engine/battle.md"
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Fighter names longer than the party status field are silently cut off, making labels ambiguous and hiding the truncation where the HP bar begins.

**Approach:** Preserve the BAT-11 layout and display short names unchanged while rendering an explicit ASCII `...` marker for long names inside the existing status-name slot.

</frozen-after-approval>

## Implementation Notes

This is a narrow fix to the stock battle UI, not a renderer or battle-layout redesign. `stock/stock_battle/startup.prg` computes six 16-pixel character slots from x=172 to the HP bar at x=276, with a 4-pixel gap; enemy labels and target labels use an eight-character limit. Add an ASCII `...` before any duplicate-name suffix when needed; keep short labels unchanged and don't move or overpaint the HP bar. G7 requires the BAT-11 spec clarification in its own commit (`6505671400`) before implementation. The real-screen tests compare 14-character party and enemy names to literal `Sho...`/`Shopk...` outputs, verify the HP field stays unchanged, restore the short party name, and compare long duplicate target names with explicit `Sho... A/B` references. Existing battle-screen goldens should continue to pin unchanged short names.

## Verification

**Commands:**
- `node --test --test-name-pattern='long party names display a visible truncation marker without covering the HP bar|renaming a duplicate target removes the other target|long duplicate target labels keep their suffix after the visible marker' packages/core/test/battle-ui-refresh.test.ts` — PASS, 3/3; the new party/enemy test took 646 ms, the existing duplicate-rename test 1,285 ms, and the long-duplicate test 956 ms (3,112 ms total).
- `node --test --test-name-pattern='a seeded battle opens the command box for the first charged player' packages/core/test/battle-ui-screen.test.ts` — PASS, 1/1 in 1,671 ms; existing short-name golden frames stayed unchanged.
- Perturbation: temporarily removed the marker and reran the focused party/enemy test; it failed at “the rendered long name ends in a visible ellipsis” (pixel hash differed from explicit `Sho...`). Restored the marker and reran the three focused tests; all passed.
