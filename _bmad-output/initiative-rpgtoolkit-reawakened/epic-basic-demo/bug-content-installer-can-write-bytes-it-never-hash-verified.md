---
type: bug
title: "Content installer can write bytes it never hash-verified"
ticket: bug-content-installer-can-write-bytes-it-never-hash-verified
tracker_id: "#4586"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4586"
status: in-review
---

# Content installer can write bytes it never hash-verified

## Symptom, evidence and acceptance

**Symptom.** `packages/editor-model/src/content-pack.ts:317-334`: `verifyContentInstall` hashes `file.read()` and discards the bytes; `contentContribution` reads again; `createNewProject` writes the second read. A reader returning different bytes on the second call writes unverified bytes (the bundled cache hides it; the shared installer does not enforce it).

**Proves the fix.** Verification returns the exact bytes project creation writes, and a test with a reader whose second result differs proves nothing unverified reaches disk.


## Acceptance gate

Keep this open until PR #4561 is reviewed and merged and the focused tests named above pass. This unlisted leaf carries the existing GitHub tracker id; it does not create another issue or edit the shared ticket index.
