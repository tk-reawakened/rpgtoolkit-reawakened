---
type: bug
title: "Review evidence references are not directly navigable"
ticket: 30
status: in-review
---

# Review evidence references are not directly navigable

## Symptom and evidence

The draft defect references use plain planning labels that generic issue publication emits without an evidence link.

Second contract review: tickets.toml review-entry references, beginning at18; migrate-tickets-to-github.py:251–252. This is a planning defect found in the unmerged `docs/4036-epic-33-inception` draft, not a runtime failure claim.

## Correction and proof

Use canonical full repository URLs for every review-defect evidence plan; published bodies also embed the evidence and plan link.

Every tracked review finding has a navigable canonical evidence link after merge.

The inception PR fixes this planning defect; future game/provider implementation remains open.
