---
type: bug
title: "Generated content catalog drift is not gated in editor builds"
ticket: bug-generated-content-catalog-drift-is-not-gated-in-editor-builds
tracker_id: "#4579"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4579"
status: in-review
---

# Generated content catalog drift is not gated in editor builds

## Symptom, evidence and acceptance

**Symptom.** `tools/content/generate.mjs:92-101` `--check` is not wired into editor builds or required CI, while the release contract says drift fails the build. The new test compares opening file bytes and catalog ids, not embedded manifest text or catalog hashes, so a summary-only change ships stale wizard metadata.

**Proves the fix.** Run the exact generator check after the core build and before packaging each editor distribution; test embedded manifest text and catalog hashes.


## Acceptance gate

Keep this open until PR #4561 is reviewed and merged and the focused tests named above pass. This unlisted leaf carries the existing GitHub tracker id; it does not create another issue or edit the shared ticket index.
