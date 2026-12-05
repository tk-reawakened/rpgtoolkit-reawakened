---
type: bug
title: "Custom Settings has no shared preference write handoff"
ticket: 24
status: in-review
---

# Custom Settings has no shared preference write handoff

## Symptom and evidence

a11yPref is read-only; neither current menu facade nor VM screen whitelist supplies the required phone/title Settings action.

Draft34.7 plan:23–25; core/src/script/plugin.ts:253–299 and vm.ts:3089–3093; A11Y-9 and rpgcode-functions.md a11yPref row. Found during independent review of the unmerged inception draft on branch `docs/4036-epic-33-inception`; these are planning defects, not claims that an unimplemented game failed at runtime.

## Correction and proof

Assign34.7 a docs-first presentation-independent Settings model/action surface over the ui owner, including authored-screen routing; name title/phone consumption.

Independent re-review confirms both query and user-activated write ownership, without a second store or stock-menu detour.

The inception PR fixes this plan defect. The future implementation and provider issues remain open; closing this bug must not close their feature acceptance.
