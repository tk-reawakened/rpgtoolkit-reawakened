---
title: "Stock battle panel shows long-name marker"
type: bugfix
ticket: bug-stock-battle-name-clipping
created: 2026-12-14
status: built
baseline_revision: a99d9c608cd37c3509a94773e591c5a4648ab1bd
route: oneshot
route_source: pinned
risk: low
review: quick
review_source: pinned
lenses_ran: [quick]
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

This is a narrow fix to the stock battle UI, not a renderer or battle-layout redesign. BAT-11 (`docs/spec/engine/battle.md#bat-11`) distinguishes the six-character party-status field from eight-character enemy labels and the separate eight-character target-picker cap for every candidate, ally or enemy; ordinary overlong target names get the marker too, and any duplicate suffix stays within the cap. `stock/stock_battle/startup.prg` applies the marker only when needed, before a duplicate suffix, without moving or overpainting the HP bar. Real-screen tests compare 14-character party and enemy names to literal `Sho...`/`Shopk...` outputs, assert white ink in the upper sixth 16-pixel cell for a six-character name and none for a five-character name (excluding the lower ellipsis dots), use an HP-side crop across the full name-row height to catch spill past x=275, restore the short party name, and compare long duplicate target names with explicit `Sho... A/B` references. Existing battle-screen goldens should continue to pin unchanged short names.

## Verification

**Commands (after merging `origin/main` at `f9817e35195d62a7159bcae190b13d0cf5d39282`):**
- `node --test --test-name-pattern='party status name field uses all six character slots|long party names display a visible truncation marker without covering the HP bar|renaming a duplicate target removes the other target|long duplicate target labels keep their suffix after the visible marker' packages/core/test/battle-ui-refresh.test.ts` — PASS, 4/4; boundary 987 ms, party/enemy 500 ms, existing duplicate-rename 1,224 ms, long-duplicate 763 ms (3,899 ms total).
- `node --test --test-name-pattern='a seeded battle opens the command box for the first charged player' packages/core/test/battle-ui-screen.test.ts` — PASS, 1/1 in 1,719 ms; existing short-name golden frames stayed unchanged.
- `BATTLE_UI_GOLDEN=record node --test --test-name-pattern='a healing item can target and revive a fallen ally, and a defeated enemy keeps its slot' packages/core/test/battle-ui-screen.test.ts` — PASS; refreshed the defeated frame draw-list hash after the stock-battle script change. The frame's pixels are unchanged, and the same test without record mode — PASS, 1/1.
- `pnpm script:dogfood:record` — PASS; regenerated `packages/script-cli/baselines/index.json` and `packages/script-cli/baselines/stock-battle-test.json` for source line shifts. `pnpm script:dogfood` — PASS.
- `EPIC8_ACCEPTANCE_RECORD=1 node --test --test-name-pattern='integrated stock menu play-through covers items, equip, abilities, time, gold, and matches committed golden' packages/core/test/epic-8-acceptance.test.ts` — PASS; refreshed the state hashes changed by the stock-battle startup script update. Draw hashes and gameplay events stayed unchanged. The same command without record mode — PASS, 1/1.
- Perturbations: removing the marker made the party/enemy test fail at “the rendered long name ends in a visible ellipsis” (pixel hash differed from explicit `Sho...`). Appending a fourth dot to every overlong label failed at “the marker does not spill into the HP-side name row or bar”; the expanded crop includes x=276–279, y=370–371. Reducing the party-status cap from six to five failed the boundary test at “the sixth 16-pixel party-name slot is rendered.” Changing the fit predicate from `len(name) > available` to `>=` failed at “six characters render white ink in the sixth cell above ellipsis dots,” proving the oracle rejects an inclusive cutoff that would display `123...` instead of `123456`. Restored production code and reran all four focused tests; all passed.
