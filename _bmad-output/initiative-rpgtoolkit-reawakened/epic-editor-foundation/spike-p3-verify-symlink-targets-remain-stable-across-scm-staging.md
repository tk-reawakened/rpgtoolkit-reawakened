---
id: 40
tracker_id: "#5209"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5209"
type: spike
title: "P3: Verify symlink targets remain stable across SCM staging"
parent: epic-editor-foundation
covers: [CAP-18]
after: [15]
assignee: ""
refined: false
hitl: true
risk: low
---

# P3: Verify symlink targets remain stable across SCM staging

## Description

Determine whether an external process can retarget a POSIX symlink between stage preflight and the adapter reading its target, so the staged Git tree can differ from the preview. The reviewer traced but did not reproduce the race. No ticket waits on the answer; the owner requested this P3 evidence check after story 11.15 merged.

## Approach

Time box: one controlled selected-folder experiment in each host and a short result note. Good enough is evidence showing whether the previewed target can differ from the staged tree.

1. Pause Stage deterministically between preflight and symlink-target read, then retarget the POSIX symlink from an external process while Stage is pending.
2. Resume and compare the previewed target with the staged Git tree. Run the same scenario in browser and Electron without sleeps or timing-dependent assertions.
3. Record the evidence and owner conclusion. Do not assume a behavior change; if the mismatch reproduces, ask the owner whether to promote it to a fix.

## Acceptance Criteria

Verify: A deterministic selected-folder browser and Electron experiment either reproduces or rules out a preview/index mismatch; evidence and the owner's conclusion are recorded in this issue and the 11.15 plan.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-foundation/epic-editor-foundation.md
- story — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-foundation/story-offer-shared-git-surface-in-browser-and-desktop-hosts-plan.md, Review Triage Log
- tracker — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5209

## Notes

- Risk: Low because the race remains theoretical and was not reproduced; promote only if a controlled experiment reproduces it.

