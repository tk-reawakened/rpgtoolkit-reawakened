---
type: bug
title: "Stock-screen proof exceeded one second without a bounded exception"
tracker_id: "#4572"
status: in-review
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4572"
---

# Stock-screen proof exceeded one second without a bounded exception

## Symptom and evidence

Measured ~1.4 s before the fix; the exception named no limit and re-decoded five PNGs per sample. Reduced work (decode once, stop at first match, one raster per assertion) and bounded the exception at 3 s (measured ~1.7 s) with enhancement #4615 as the way out. Verified fix: commit f7b6d8e on PR #4558.

## Acceptance

The test carries a numeric limit and a removal path per the guardrail logging rules, or runs under one second.

## Status and ownership

Tracked by GitHub issue #4572 (see `remote`); do not create another issue for it. Unlisted BMad leaf: no entry in the shared `tickets.toml`. Keep this leaf and the issue open until the fix is independently verified and merged. Supplied owner art is not replaced or edited.
