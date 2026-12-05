---
type: bug
title: "Starter graph serializes unrelated asset and guide work"
ticket: 23
status: in-review
---

# Starter graph serializes unrelated asset and guide work

## Symptom and evidence

33.7 waits for all props despite title elements belonging to33.6; guide33.14 waits for acceptance-only33.13.

Draft tickets.toml:85 and169; title ownership in33.6 and guide walkthrough requiring one supported edit. Found during independent review of the unmerged inception draft on branch `docs/4036-epic-33-inception`; these are planning defects, not claims that an unimplemented game failed at runtime.

## Correction and proof

Remove the title-to-props edge and pin the guide to33.12 plus11.7, with both guide and creator proof joining before closure.

Dependency validation and re-review confirm no artificial edges or missing real provider, and both branches still reach closing acceptance.

The inception PR fixes this plan defect. The future implementation and provider issues remain open; closing this bug must not close their feature acceptance.
