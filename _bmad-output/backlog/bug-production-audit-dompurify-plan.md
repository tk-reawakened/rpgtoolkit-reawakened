---
type: bugfix
title: "Patch the production DOMPurify dependency"
ticket: bug-production-audit-dompurify
tracker_id: "#4038"
status: done
risk: low
---

# Patch the production DOMPurify dependency

## Scope

Update only Monaco's existing DOMPurify override to the first patched release, regenerate the lockfile, and match the third-party notice. Preserve the selected Apache-2.0 terms, application code, audit settings and merge gates. This is dependency maintenance, not a sanitizer reimplementation.

## Verification

Use the reported CI audit failure as the baseline. After the update, require a frozen install, production audit, licence and provenance checks, focused editor static checking, and ticket identity/store checks. Independent review and green CI gate precede merge. No new test pins a mutable dependency version.

## Completion

PR [#4051](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4051) merged after independent review and successful CI run `47196371868`, closing #4038. The frozen install, production audit, licence/provenance checks, editor static build and ticket checks passed. Starter Epic #4036 remains open.
