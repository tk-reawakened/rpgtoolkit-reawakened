---
type: bug
title: "Content pack accepts a start-up program the exporter strips"
ticket: bug-content-pack-accepts-a-start-up-program-the-exporter-strips
tracker_id: "#4576"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4576"
status: in-review
---

# Content pack accepts a start-up program the exporter strips

## Symptom, evidence and acceptance

**Symptom.** The manifest validator accepts a listed `start.startupPrg` such as `*.spec.prg`, but `packages/editor-model/src/package-export.ts:119-122` deliberately strips it, so export then fails its startup-file check.

**Proves the fix.** Reject editor-only startup paths in manifest validation (or in export with a clear message), and add a test that such a pack is refused before distribution.


## Acceptance gate

Keep this open until PR #4561 is reviewed and merged and the focused tests named above pass. This unlisted leaf carries the existing GitHub tracker id; it does not create another issue or edit the shared ticket index.
