---
type: bug
title: "Stock battle panel clips fighter names longer than about seven characters"
tracker_id: "#4557"
status: ready-for-dev
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4557"
---

# Stock battle panel clips fighter names longer than about seven characters

## Symptom and evidence

`docs/spec/engine/battle.md#bat-11` draws the row name at a 16 px font with the HP bar at x=276 in a panel starting at x=160. A ten-character name runs under the bar: the generic-party proof shows `Shopkepe`, `Villag`, `Courie` in `media/basic-demo/workbench/people-creatures/proof/battle-screen.png` (rendered from `packages/core/test/starter-people-creatures.test.ts`, "the family draws in the stock battle slots").

## Acceptance

A rendered 14-character name is truncated with a visible marker or does not run under the HP bar, the spec records the long-name rule, and short names are unchanged.

## Status and ownership

Tracked by GitHub issue #4557 (see `remote`); do not create another issue for it. Unlisted BMad leaf: no entry in the shared `tickets.toml`. Keep this leaf and the issue open until the fix is independently verified and merged. Supplied owner art is not replaced or edited.
