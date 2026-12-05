---
type: bug
title: "Moving walk proof moved south cels along X with manual frame picks"
tracker_id: "#4665"
status: in-review
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4665"
---

# Moving walk proof moved south cels along X with manual frame picks

## Symptom and evidence

The first moving proof advanced world/camera X with south-facing cels and selected frames with i%4, so it did not prove the walk clip; pose comparison was confounded by moving terrain. Fixed on the branch by Y movement, ANM delay + frameAt selection, and isolated pose frames.

## Acceptance

South Y movement, clip-driven frame selection and isolated pose comparison; keep open until reviewed and merged.

## Status and ownership

Tracked by GitHub issue #4665; do not create another issue. Unlisted BMad leaf: no entry in the shared `tickets.toml`. Fix is on `feat/4382-starter-characters`; keep open until reviewed and merged.
