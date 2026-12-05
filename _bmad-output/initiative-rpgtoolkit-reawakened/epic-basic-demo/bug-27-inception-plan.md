---
type: bug
title: "Accessibility pins schema and seams instead of actual surfaces"
ticket: 27
status: in-review
---

# Accessibility pins schema and seams instead of actual surfaces

## Symptom and evidence

The draft substitutes message UI for cursor maps, menu controller for default screens, and protocol schema for live presentation.

Draft Epic34 tickets.toml:50–66; providers4.25/#411,8.8/#585,9.16/#1018 versus4.21,8.7,9.2. Found during independent review of the unmerged inception draft on branch `docs/4036-epic-33-inception`; these are planning defects, not claims that an unimplemented game failed at runtime.

## Correction and proof

Add4.25/8.8 to navigation and pin9.16 live loop for host/tree work; keep9.2 as protocol reference unless changed.

Store and source-based re-review confirm the actual delivered surfaces and loop are pinned with matching initiative owners.

The inception PR fixes this plan defect. The future implementation and provider issues remain open; closing this bug must not close their feature acceptance.
