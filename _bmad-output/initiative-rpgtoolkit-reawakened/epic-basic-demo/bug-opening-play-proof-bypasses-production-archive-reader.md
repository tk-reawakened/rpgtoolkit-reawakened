---
type: bug
title: 'Opening play proof bypasses the production archive reader'
ticket: bug-opening-play-proof-bypasses-production-archive-reader
tracker_id: "#4605"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4605"
status: in-review
---

# Opening play proof bypasses the production archive reader

## Symptom

The export/play proof built its own file map and main-file path instead of booting from the distribution package the player reads.

## Evidence and fix

Fixed in the draft by booting from the archive's own `readDistributionManifest` main and asserting it equals the exported main; the archive is the only input.

## Acceptance

The proof must fail if the production package reader rejects the archive or the manifest main is not used.

Keep open until PR #4561 is reviewed and merged; this unlisted leaf carries the existing tracker id.
