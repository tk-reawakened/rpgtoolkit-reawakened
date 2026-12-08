---
id: 102
type: bug
title: "content:generate writes its catalog and bundle through output or ancestor symlinks, and a bad second destination fails after the first is replaced"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#4801"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4801"
refined: true
hitl: false
risk: medium
severity: P2
---

# content:generate writes its catalog and bundle through output or ancestor symlinks, and a bad second destination fails after the first is replaced

## Description

The generator replaces both outputs without checking their destinations first. A symlinked output, or a symlinked ancestor under the root, is followed and the target outside the root is overwritten; and because the catalog is written first, a bad second destination (a directory, or a missing or unwritable directory) fails after the catalog has already been replaced. Generation must refuse unsafe destinations before replacing either output and must not write through a link.

## Reproduction

1. Create a temporary project root containing one real content pack and the bundle's output directory.
2. Make an output, or an ancestor directory of one, a symlink to a path outside the root.
3. Separately, make the second destination a directory, or remove or make unwritable its parent directory.
4. Expected: generation refuses before replacing anything and the symlink target is unchanged; with the second destination invalid, the first output keeps its previous bytes.

## Cause Hypothesis

The outputs were written with plain `writeFileSync` calls and no destination preflight. The pack readers already refused links (`safeFile`), but the outputs did not.

## Acceptance Criteria

1. **Links are refused before writing**
   **Given** an output file or any ancestor under the root is a symlink
   **When** generation runs
   **Then** it refuses, writes nothing through the link, and the link target is unchanged.
2. **A bad second destination leaves the first output untouched**
   **Given** the second destination is a directory, its parent directory is missing or unwritable, or a file blocks an ancestor
   **When** generation would replace the first output
   **Then** it refuses before the first output changes.
3. **Failure during replacement restores what was replaced**
   **Given** an injected failure while replacing the second output
   **When** generation has already replaced the first
   **Then** the first output is restored and no temporary files remain.
4. **Normal generation is unchanged**
   **Given** a valid root
   **When** generation runs and `--check` runs afterwards
   **Then** both outputs are correct, modes are preserved, and `--check` passes.
5. **Focused temporary-root proofs**
   **Given** `node --test tools/content/test/generate-outputs.test.mjs`
   **When** it runs
   **Then** each case above is proved against the real generator.

## References

- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4801
- pull request — https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4750
- implementation — `tools/content/generate.mjs` (`assertOutputSafe`, `writeOutputs`), branch `fix/4750-safe-catalog-writes`
- proofs — `tools/content/test/generate-outputs.test.mjs`

## Notes

- The preflight/staging fix is `ac6fb06a944c43c40991fa4572dec72f30cfd718`; the concurrent-modification defect found while reviewing it is tracked separately as #4807.
- Generated catalog content, schema and the accepted asset set are unchanged.
