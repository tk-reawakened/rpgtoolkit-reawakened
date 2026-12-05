---
type: bug
title: "Phone restore proof lacks an earlier real quest record"
ticket: 18
status: in-review
---

# Phone restore proof lacks an earlier real quest record

## Symptom and evidence

33.8 requires message/objective restore, but dependent 33.9 was the first owner of those records.

Draft story-08-plan.md:17–23 and tickets.toml:104–109. Found during independent review of the unmerged inception draft on branch `docs/4036-epic-33-inception`; these are planning defects, not claims that an unimplemented game failed at runtime.

## Correction and proof

Deliver one actual Destiny message/main objective and their saved-state handoff in 33.2; require normal in-world phone activation.

Independent re-review confirms a real record provider precedes 33.8 and no test-only entry point can satisfy the phone proof.

The inception PR fixes this plan defect. The future implementation and provider issues remain open; closing this bug must not close their feature acceptance.
