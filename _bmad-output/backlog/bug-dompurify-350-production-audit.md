---
id: 74
type: bug
title: "Production audit rejects vulnerable DOMPurify below 3.5.0"
parent: none
covers: []
after: []
assignee: ""
refined: true
hitl: false
risk: low
severity: P1
tracker_id: "#4110"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4110"
---

# Production audit rejects vulnerable DOMPurify below 3.5.0

## Description

The production dependency audit blocks otherwise reviewed pull requests because Monaco resolves a DOMPurify release covered by a new high-severity advisory. The production dependency tree must pass without suppressing the advisory or weakening the merge gate.

## Reproduction

1. Use PR #4075 at `1558a7386d417f2467645b6dbd0b1f1f2b7796e0`, or current main `4e1587c`.
2. Install the frozen lockfile and run `pnpm audit --prod`.
3. The captured CI run reports `editor-ui > monaco-editor > dompurify`, advisory `GHSA-hrxw-jjj6-2g2j`, and exits unsuccessfully. The advisory affects releases below 3.5.0 and names 3.5.0 as the patched release.

The recorded CI failure is the reproduction evidence. Do not repeat the failing audit just to confirm it.

## Cause Hypothesis

The production resolution still selects 3.4.18. That release fixed an earlier advisory but is covered by this new one. Unrelated feature changes do not explain the failure.

## Acceptance Criteria

1. **The production audit passes without an exception.** Given a frozen install of the revised dependency tree, when `pnpm audit --prod` runs, then it succeeds without an advisory ignore, a weaker threshold or a bypassed gate.
2. **The update stays narrow and attributable.** Given the resolved production dependencies and shipped notices, when their versions and terms are checked, then DOMPurify is patched, the notice matches that release, Apache-2.0 remains the selected licence, and Monaco and unrelated dependencies remain unchanged.
3. **The editor still builds.** Given the patched production dependency, when `pnpm exec tsc -b packages/editor-ui`, the production editor bundle used by `pnpm browser:build`, and `pnpm licence` run, then they pass. The unchanged required CI gate must pass on the independently reviewed head before merge.
4. **Or no change is needed, with proof.** If current remote main already resolves a patched release, record its full SHA and successful audit, licence and editor-build evidence, including matching notices and unchanged audit/merge gates, instead of adding a redundant change. Only that complete evidence supersedes the repair criteria.

## References

- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4110
- reproduction — https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/47245456574/job/144747623572
- advisory — https://github.com/advisories/GHSA-hrxw-jjj6-2g2j
- constraint — docs/guardrails.md, G6

## Notes

- Decision: The owner authorized autonomous prerequisite fixes and reviewed PR creation/merge while continuing #2322. This repair stays in a separate PR and does not change the native-brush contract.
- Risk: low; a narrow transitive security update with unchanged application code and existing audit/merge gates. The audit finding does not prove this application's Markdown configuration is exploitable.
