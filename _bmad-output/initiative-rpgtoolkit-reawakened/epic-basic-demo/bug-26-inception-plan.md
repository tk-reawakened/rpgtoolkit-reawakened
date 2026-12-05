---
type: bug
title: "Accessibility mapping leaves stock battle navigation unowned"
ticket: 26
status: in-review
---

# Accessibility mapping leaves stock battle navigation unowned

## Symptom and evidence

The new mapping could close on menus/dialogs while stock battle continues polling legacy get() keys.

Draft Epic34 tickets.toml:46–66; stock/stock_battle/startup.prg:2657–2663; ADR0017 battle/all-input requirement. Found during independent review of the unmerged inception draft on branch `docs/4036-epic-33-inception`; these are planning defects, not claims that an unimplemented game failed at runtime.

## Correction and proof

Assign stock battle action/cursor migration to34.4 and tree/host proof to34.7; pin7.11 and declareEpic7 ownership.

Independent re-review confirms stock battle is explicitly required by navigation and host acceptance and reaches the consumer graph.

The inception PR fixes this plan defect. The future implementation and provider issues remain open; closing this bug must not close their feature acceptance.
