---
type: bug
title: "Mum yoga candidate: 4x preview and derivation JSON are stale pre-cleanup artifacts"
tracker_id: "#4656"
status: done
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4656"
---

# Mum yoga candidate: 4x preview and derivation JSON are stale pre-cleanup artifacts

## Symptom and evidence

The staged cel has binary alpha, but `mum-yoga-32x64-4x.png` has ~150 alpha values (fringes) and `mum-yoga-32x64.json` lists them with a pre-cleanup "nearest factor 0.044" note. Independent review 2026-12-05.

## Acceptance

Preview and JSON are regenerated from the exact staged PNG (binary alpha; Lanczos record); pre-cleanup metadata is kept under a labelled path; a check asserts the preview alpha set equals the cel's.

## Status and ownership

#4656 closed by #5509. The [recorded derivation](mum-yoga-candidate-evidence.md) reproduces the cel and preview byte for byte. `packages/core/test/starter-mum-yoga.test.ts` checks their alpha sets and the staged frame hash.
