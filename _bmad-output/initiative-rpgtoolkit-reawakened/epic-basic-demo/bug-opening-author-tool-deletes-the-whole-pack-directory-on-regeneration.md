---
type: bug
title: "Opening author tool deletes the whole pack directory on regeneration"
ticket: bug-opening-author-tool-deletes-the-whole-pack-directory-on-regeneration
tracker_id: "#4581"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4581"
status: in-review
---

# Opening author tool deletes the whole pack directory on regeneration

## Symptom, evidence and acceptance

**Symptom.** `tools/content/basic-demo-opening/author.mjs:365-369` recursively deletes the whole pack directory before the first write. An untracked artist handoff or manual file disappears without warning; a failed run leaves an incomplete pack.

**Proves the fix.** Refuse unexpected files before changing anything and stage/swap only known generated outputs; tests show an unknown file survives and a failed run leaves the prior pack intact.


## Acceptance gate

Keep this open until PR #4561 is reviewed and merged and the focused tests named above pass. This unlisted leaf carries the existing GitHub tracker id; it does not create another issue or edit the shared ticket index.
