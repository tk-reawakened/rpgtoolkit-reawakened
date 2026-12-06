---
type: bug
title: "Darren side walks: second contact reused the foreground leg and the toe slid"
tracker_id: "#4670"
status: in-review
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4670"
---

# Darren side walks

## Symptom and evidence

The first east/west walk sheets used the same foreground leg for both contacts; the east toe slid ~11-12 px in the
contact->passing transition. Per-cel JSON out fields also named intermediate `-1.png` files (now fixed to the committed
A/B/C/D files).

## Fix

Redrew the second contact and its pass as an opposite-leg pair (east 01a2471a, west 01a2471b), replaced B/D cels,
rebuilt ANMs/plates. Actual planting pending independent re-review; no fixed-slide claim.

## Status

Tracked by #4670. Unlisted BMad leaf. Keep open until re-reviewed and merged.
