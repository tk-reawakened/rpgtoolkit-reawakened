---
type: bug
title: 'Destiny inbox text and displayed dialogue can diverge'
ticket: bug-destiny-inbox-and-displayed-dialogue-can-diverge
tracker_id: "#4604"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4604"
status: in-review
---

# Destiny inbox text and displayed dialogue can diverge

## Symptom

The saved phone message and the dialogue shown in the opening could be edited independently, so a creator changing one left the other stale.

## Evidence and fix

Fixed in the draft by storing one sender/text record per message and building the displayed lines from those same variables; the opening e2e asserts the saved text.

## Acceptance

`Prg/home-enter.prg`, `content/basic-demo/opening/Prg/home-enter.prg`, and the opening e2e must keep the saved and shown text identical.

Keep open until PR #4561 is reviewed and merged; this unlisted leaf carries the existing tracker id.
