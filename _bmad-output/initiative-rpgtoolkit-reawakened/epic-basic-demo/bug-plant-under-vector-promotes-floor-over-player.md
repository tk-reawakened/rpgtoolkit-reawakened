---
type: bug
title: 'Plant under-vector promotes floor over the player'
ticket: bug-plant-under-vector-promotes-floor-over-player
tracker_id: "#4606"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4606"
status: in-review
---

# Plant under-vector promotes floor over the player

## Symptom

The plant's under-vector rectangle included floor rows, so the promoted redraw painted floor over the player.

## Evidence and fix

Removed the under-vector for this small prop; the board test asserts no type-2 vector promotes floor. Walk-behind remains explicitly unproven.

## Acceptance

A game-scale render must show no floor over the sprite; final walk-behind behaviour remains future work, not claimed.

Keep open until PR #4561 is reviewed and merged; this unlisted leaf carries the existing tracker id.
