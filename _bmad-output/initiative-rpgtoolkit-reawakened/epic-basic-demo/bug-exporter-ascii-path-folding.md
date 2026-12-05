---
type: bug
title: "Exporter loses ASCII-only path folding in the shared exclusion predicate"
ticket: bug-exporter-ascii-path-folding
tracker_id: "#4647"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4647"
status: in-review
---

# Exporter loses ASCII-only path folding in the shared exclusion predicate

## Symptom

The shared exporter predicate used Unicode `toLowerCase()` instead of the exporter's ASCII `foldPath`, so `Notes/home.tKrscn` was silently stripped while `producedArchiveViolations` still folded with `foldPath`.

## Evidence

Introduced in `300975f5ab` while sharing exclusions with pack validation (#4644); fixed in the same commit by restoring `foldPath`. Export tests cover an ASCII `.TKRSCN` exclusion and the preserved Unicode Kelvin-sign spelling in the produced archive; the editor-only initial-board test uses a non-scene `.tkrpack` and asserts the missing-inventory error.

## Acceptance

The produced archive excludes ASCII case variants and preserves distinct Unicode spellings; tests are in `packages/editor-model/test/package-export.test.ts`. Keep open until PR #4561 is reviewed and merged.
