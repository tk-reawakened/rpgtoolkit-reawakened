---
type: bug
title: "Continue assumes a non-mutating valid-save preflight"
ticket: 28
status: in-review
---

# Continue assumes a non-mutating valid-save preflight

## Symptom and evidence

The draft disables Continue until a valid save exists, but savelist only returns filenames and successful Load mutates live state.

Draft starter-contract.md:19; core/src/script/packs/menu.ts:250–260 and save-game.md:59–66. Found during independent review of the unmerged inception draft on branch `docs/4036-epic-33-inception`; these are planning defects, not claims that an unimplemented game failed at runtime.

## Correction and proof

Enable for candidate files, validate only on normal activation, preserve title usability and save bytes on corrupt/incompatible refusal, and cover both cases.

Independent re-review confirms no missing validity API or state-mutating probe is assumed and corrupt-only/incompatible-only cases are explicit.

The inception PR fixes this plan defect. The future implementation and provider issues remain open; closing this bug must not close their feature acceptance.
