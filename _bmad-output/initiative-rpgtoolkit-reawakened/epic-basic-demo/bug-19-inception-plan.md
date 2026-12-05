---
type: bug
title: "Demo import acceptance omits complete startup activation"
ticket: 19
status: in-review
---

# Demo import acceptance omits complete startup activation

## Symptom and evidence

33.11 only proves that import does not change startup, not that separate activation produces a playable imported Demo.

Draft story-11-plan.md:17 versus starter-contract.md:69; boot consumes initChar and initBoard as well as startupPrg. Found during independent review of the unmerged inception draft on branch `docs/4036-epic-33-inception`; these are planning defects, not claims that an unimplemented game failed at runtime.

## Correction and proof

Preview and activate the complete Demo launch configuration, then boot it from a previously Blank project without changing other existing files.

Independent re-review confirms the positive activation path and all startup-relevant fields are covered, not only file copying.

The inception PR fixes this plan defect. The future implementation and provider issues remain open; closing this bug must not close their feature acceptance.
