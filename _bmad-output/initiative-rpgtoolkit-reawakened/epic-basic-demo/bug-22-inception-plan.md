---
type: bug
title: "Creator proof skips normal Run after reopening"
ticket: 22
status: in-review
---

# Creator proof skips normal Run after reopening

## Symptom and evidence

33.13 verifies the isolated export but omits observing reopened edits through the normal editor Run path.

Draft story-13-plan.md:13–17 versus starter-contract.md:77. Found during independent review of the unmerged inception draft on branch `docs/4036-epic-33-inception`; these are planning defects, not claims that an unimplemented game failed at runtime.

## Correction and proof

Observe each representative edit through normal Run after save/reopen, then repeat against the exact isolated archive.

Independent re-review confirms both routes and distinct item behaviour, enemy data and encounter-membership observations.

The inception PR fixes this plan defect. The future implementation and provider issues remain open; closing this bug must not close their feature acceptance.
