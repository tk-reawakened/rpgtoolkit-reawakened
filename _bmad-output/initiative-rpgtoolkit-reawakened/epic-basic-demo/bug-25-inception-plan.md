---
type: bug
title: "Starter assumes an unsupported stock Defend action"
ticket: 25
status: in-review
---

# Starter assumes an unsupported stock Defend action

## Symptom and evidence

The draft requires Defend and pins7.12, but stock battle has Fight, Special, Items and Run;7.12 is a replacement program example.

Draft tickets.toml:119–121; stock/stock_battle/startup.prg:2549–2587 and docs/spec/engine/battle.md:274. Found during independent review of the unmerged inception draft on branch `docs/4036-epic-33-inception`; these are planning defects, not claims that an unimplemented game failed at runtime.

## Correction and proof

Use7.11 stock UI and supported attack/healing Specials; remove the unrequested extra Defend command.

Independent re-review confirms every advertised battle action is covered by the consumed stock contract.

The inception PR fixes this plan defect. The future implementation and provider issues remain open; closing this bug must not close their feature acceptance.
