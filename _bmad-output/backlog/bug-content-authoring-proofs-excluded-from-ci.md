---
id: 103
type: bug
title: "bug(test-infra): tools/content tests are never discovered by CI, so the title-author guard is unenforced"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#4806"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4806"
refined: true
hitl: false
risk: medium
severity: P2
---

# bug(test-infra): tools/content tests are never discovered by CI, so the title-author guard is unenforced

## Description

The content authoring tests under `tools/content/test/` are `.mjs` files, so the TypeScript unit shards never discover them. CI therefore never ran the title-author proof, and the guard it encodes was unenforced. The catalog output-safety tests were also outside shard discovery and ran only because they were wired into the Node 24 checks lane by hand.

## Reproduction

1. Open `.github/workflows/ci.yml` at the base of PR #4750.
2. Confirm the unit shards run only the TypeScript suites, and the checks lane runs only `tools/content/test/generate-outputs.test.mjs`.
3. Delete or break a title-author invariant and observe that no CI job fails.

## Cause Hypothesis

Discovery is limited to `.test.ts` shard mapping, and the `.mjs` content proofs are not part of any CI command.

## Acceptance Criteria

1. **The title-author proof runs in CI**
   **Given** the Ubuntu Node 24 checks job
   **When** a pull request runs CI
   **Then** `node --test tools/content/test/generate-outputs.test.mjs tools/content/test/title-author-proof.test.mjs` runs in the checks lane's existing step.
2. **Breaking the guard fails the lane**
   **Given** a change that breaks a title-author invariant
   **When** CI runs
   **Then** the Node 24 checks step fails.
3. **No missing-path window**
   **Given** the step names both files
   **When** the change lands
   **Then** `title-author-proof.test.mjs` is present in the same push, so CI never runs the command against a missing path.

## References

- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4806
- pull request — https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4750
- implementation — `.github/workflows/ci.yml` (Node 24 checks step), branch `fix/4750-safe-catalog-writes`
- dependency — `tools/content/test/title-author-proof.test.mjs` (supplied by the combined integration)

## Notes

- The CI hook is `a1663fc88f17d3a5755ada89593268debc60cf10`; it is not runnable alone on its branch because the title proof file is owned by the combined integration. Verified that `tools/content/test/title-author-proof.test.mjs` exists at PR #4750 head `fa0a1105`, so the shared command runs on an integration tip carrying both.
