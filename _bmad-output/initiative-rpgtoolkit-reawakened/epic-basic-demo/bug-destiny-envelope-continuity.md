---
type: bug
title: "Destiny envelope continuity: held in south, absent in side/story"
tracker_id: "#4669"
status: in-review
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4669"
---

# Destiny envelope continuity

## Symptom and evidence

The held envelope in the south idle/walk vanished in the west/east/north idles and appeared tucked in the story pose.
Review on PR #4558 flagged the teleporting prop.

## Fix

Held envelope pixels removed from the south idle and four walk cels (filled with hand/coat colours); the prop is now
stowed in locomotion and the side/rear views; the story pose keeps it tucked as the stowed state. ANMs/plates rebuilt.

## Status

Tracked by #4669. Unlisted BMad leaf. Keep open until reviewed and merged.
