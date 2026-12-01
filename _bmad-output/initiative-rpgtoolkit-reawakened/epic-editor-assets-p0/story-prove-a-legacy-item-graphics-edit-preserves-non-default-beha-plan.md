---
title: "Prove a legacy item graphics edit preserves non-default behavior bytes"
type: feature
ticket: 19
status: done
baseline_revision: 34c737305f3c390b3aacdf5841ca050f372abcc3
risk: low
---

## Intent

Confirm that an item graphics edit does not alter equipment, eligibility, pricing, programs, effects or unknown bytes. This proves the shared document save path without adding Epic 29 item behavior controls.

## Acceptance

Given an independently encoded minor-7 item with non-default behavior and opaque residue, change only the south walk animation in the shared sprite document. Saving changes only that string in the stored bytes; reopening shows the new animation.

## Evidence

- `packages/editor-model/test/sprite-document.test.ts` writes the fixture directly from `docs/spec/formats/item.md#layout` and uses the unchanged byte ranges as its oracle, not the production item writer.
- Dropping residue only when applying the walk-animation edit made the persisted-byte assertion fail: 408 bytes instead of 412. The mutation was restored. This is a model proof, not a replacement for the P0 two-host creator journey.
- Merged as `0bac4768e1346d94eb9f8ad658941c2f9f5540e2` in [#3766](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/3766), closing #3764 after required CI.
