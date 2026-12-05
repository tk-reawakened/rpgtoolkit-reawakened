---
type: bug
title: "Offline acceptance can pass with an incomplete catalog"
ticket: 20
status: in-review
---

# Offline acceptance can pass with an incomplete catalog

## Symptom and evidence

Offline Blank/Demo creation plus a cache error message could pass while unrelated released packs were unavailable.

Draft story-12-plan.md:17 versus starter-contract.md:63 complete-release offline promise. Found during independent review of the unmerged inception draft on branch `docs/4036-epic-33-inception`; these are planning defects, not claims that an unimplemented game failed at runtime.

## Correction and proof

Interrupt a non-Demo pack, retain not-ready state, retry and verify the entire manifest, then import that pack offline.

Independent re-review confirms full-release coverage and recoverability, not only Demo cache success.

The inception PR fixes this plan defect. The future implementation and provider issues remain open; closing this bug must not close their feature acceptance.
