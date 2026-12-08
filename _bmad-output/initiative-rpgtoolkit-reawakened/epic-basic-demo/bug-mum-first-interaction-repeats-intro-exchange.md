---
type: bug
title: "Mum's first interaction repeats the opening exchange"
ticket: bug-mum-first-interaction-repeats-intro-exchange
tracker_id: "#4603"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4603"
status: in-review
---

# Mum's first interaction repeats the opening exchange

## Symptom

The five supplied opening lines played on board entry and again at the first interaction with Mum.

## Evidence and fix

The draft removes the duplicate block from `Prg/mum.prg`; the first interaction now offers lunch and later interactions give banter.

## Acceptance

A test talks to Mum twice in one session and after reload: no introductory replay, one lunch, then banter.

Keep open until PR #4561 is merged; this unlisted leaf carries the existing tracker id.
