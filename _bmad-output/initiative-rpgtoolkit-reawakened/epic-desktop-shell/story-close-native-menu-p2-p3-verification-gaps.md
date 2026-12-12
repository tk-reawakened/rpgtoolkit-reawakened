---
id: 14
type: story
tracker_id: "#5050"
title: "Close native-menu P2/P3 verification gaps"
parent: epic-desktop-shell
covers: [CAP-18]
after: [12]
hitl: false
risk: medium
---

# Close native-menu P2/P3 verification gaps

## Description

Close the remaining P2/P3 items on the [PR #5049 review checklist](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4950#issuecomment-7644892496). These are open behavior or proof gaps, not confirmed product defects. Keep test-infrastructure observations labeled as such unless ordinary user behavior reproduces a product failure.

## P2 — Normal

- [ ] Prove the Save shortcut invokes the registered Save action exactly once, in addition to persistence/readback coverage.
- [ ] Exercise a Selection action with an active board Selection context and verify its enabled state and single invocation.
- [ ] Establish and verify the intended snapshot retirement/recovery behavior after `render-process-gone`; do not claim crash recovery until demonstrated.
- [ ] Resolve the Ctrl/Cmd+W-from-Monaco boundary: verify the intended guarded-close behavior without overriding Monaco's shortcut ownership without evidence.

## P3 — Low, test infrastructure

- [ ] Exercise native OS accelerator delivery, not only Electron menu callback behavior.
- [ ] Drive the real top-frame IPC sender-authorization path in a test.
- [ ] Preserve the original assertion when `finishEditor` teardown also fails; verify error precedence.
- [ ] Keep the Linux Close miss after Run Setup cancellation as an intermittent test symptom. On the first attempt of CI run [#48977074239](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48977074239), the Game title remained visible after the single File > Close dispatch and renderer receipt. The failed-job rerun on the same SHA passed without source changes. Do not retry the click; if ordinary user behavior reproduces it, reclassify and fix as a product defect.
- [ ] The unrelated board-journey assertion mismatch (expected “Journey chest,” observed “Object proof item”) is outside this story. Route it to that test's owning ticket if it recurs; do not expand the native-menu change to absorb it.

## Done when

Each P2 item has a direct, deterministic behavior proof or a documented evidence-based disposition. P3 test-infrastructure items are either corrected or shown not to recur under the existing single-attempt assertions. Any reproducible user-facing failure is reclassified and fixed at its actual priority.

## Context

PR #5049 delivered the native application menu for story #4950. Its independent code review at `ae99d3a26591cc742dfc1b3f20a43e5c2f061c9c` found no P0/P1. Final commit `b78b2c8d3c1bba1fb2d13f0c73a6d3a832512ed2` only finalized the story plan/review record. Exact-head CI run [#48977074239](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48977074239) had the intermittent Close and board-journey first-attempt symptoms above; failed-job rerun passed unchanged. Issue #1761 remains open for installed-OS file-association proof.

## References

- Parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-desktop-shell/epic-desktop-shell.md
- PR #5049 review checklist and evidence — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4950#issuecomment-7644892496
- Exact-head CI and intermittent Close symptom — https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48977074239
