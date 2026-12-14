---
id: 119
type: bug
title: "Prove extras-rights required CI fails on a hosted violation"
parent: epic-fast-feedback
covers: []
after: []
assignee: ""
tracker_id: "#5168"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5168"
refined: false
hitl: false
risk: low
severity: P3
---

# Prove extras-rights required CI fails on a hosted violation

## Description

A passing required content CI run shows that the extras-rights proof passes, but does not show that a rights violation fails the hosted check and its aggregate gate. A local `NOASSERTION` mutation failed the focused proof, but no hosted negative run is recorded. This is a P3 test-infrastructure evidence gap, not an observed product defect.

## Reproduction

1. Read the required content CI evidence for PR #5165. The hosted run is green.
2. Mutate an extras-rights manifest value locally to `NOASSERTION` and run the focused proof. The local assertion fails (81/82).
3. Compare the evidence: no hosted run with this failing condition or a failed aggregate gate is recorded.

Actual: only the local failure and hosted green path are evidenced. Expected: a controlled hosted failure proves the required `checks` job and `gate` reject a genuine extras-rights violation.

## Cause Hypothesis

The proof was exercised locally and a green hosted run was observed, but the CI failure propagation has not been demonstrated with a failing extras-rights condition.

## Acceptance Criteria

1. **A hosted rights violation fails the required gate**
   **Given** an isolated branch with a controlled extras-rights violation
   **When** its GitHub Actions workflow runs
   **Then** the required `checks` job and aggregate `gate` fail on that condition.
2. **The failing state is never merged**
   **Given** the hosted failure is recorded
   **When** the controlled violation is removed and the branch is restored
   **Then** the restored run’s `checks` log shows `tools/content/test/extras-rights.test.mjs` executed and passed, the required `gate` is green, and the issue records both run URLs and commit SHAs.
3. **Or: existing evidence already proves the behavior**
   **Given** the hosted workflow evidence
   **When** it is checked
   **Then** the hosted failure is attributable to the rights violation, and the restored-green run’s `checks` log shows `tools/content/test/extras-rights.test.mjs` executed and passed with a green `gate`; both run URLs and commit SHAs are recorded here, and no change is needed.

## References

- Parent story — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5149
- Related pull request — https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/5165
- Required CI workflow — `.github/workflows/ci.yml`, `checks` and aggregate `gate` jobs

## Notes

- Evidence: a local `NOASSERTION` mutation failed the focused rights proof (81/82); hosted green run #49302381090 passed at `722d16780d5e6e9ed5aa8ed580764d19b0a5cb1a`. No hosted red-path run has been recorded.
- Latest control: run [#49308238330](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/49308238330) on head `79dc65d6ad63c99770ee50259cec0baf0f1b4fbf` passed the required `gate` and `mobile-proof-present` in attempt 1. The advisory mobile-job failure is tracked separately in #3928 and did not change the required gate. PR #5165 merged at `a520523b746c000e60893a439f454246060f0262`. The hosted red-path remains unproven.
