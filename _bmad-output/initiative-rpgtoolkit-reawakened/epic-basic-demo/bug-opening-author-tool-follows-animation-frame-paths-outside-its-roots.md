---
type: bug
title: "Opening author tool follows animation frame paths outside its roots"
ticket: bug-opening-author-tool-follows-animation-frame-paths-outside-its-roots
tracker_id: "#4584"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4584"
status: in-review
---

# Opening author tool follows animation frame paths outside its roots

## Symptom, evidence and acceptance

**Symptom.** `tools/content/basic-demo-opening/author.mjs:189-192` joins animation frame image names into a source read and reuses them as output paths (~365-369) without containment. A malformed archived clip can read/write outside the intended trees; symlinks are not rejected.

**Proves the fix.** Canonicalise and resolve each path under its own root before either operation, reject symlinks, and add a test with a malicious clip that writes nothing outside the roots.


## Acceptance gate

Keep this open until PR #4561 is reviewed and merged and the focused tests named above pass. This unlisted leaf carries the existing GitHub tracker id; it does not create another issue or edit the shared ticket index.
