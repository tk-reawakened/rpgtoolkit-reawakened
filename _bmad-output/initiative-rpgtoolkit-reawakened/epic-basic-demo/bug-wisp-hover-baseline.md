---
type: bug
title: "Wisp claimed hover but was baseline-planted; plate/provenance stale"
tracker_id: "#4673"
status: in-review
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4673"
---

# Wisp hover / provenance

## Symptom

The candidate claimed a floating spirit but sat on baseline row 62; the compare plate showed the old baseline image and
the embedded provenance bounds were pre-lift.

## Fix

Cel lifted 8 px (bottom 54), second hover frame 12 px, `candidate-hover-south.anm` (2 frames, 0.15 s); plate rebuilt and
provenance distinguishes raw vs final lifted bounds.

## Status

Tracked by #4673. Unlisted BMad leaf. Keep open until reviewed and merged.
