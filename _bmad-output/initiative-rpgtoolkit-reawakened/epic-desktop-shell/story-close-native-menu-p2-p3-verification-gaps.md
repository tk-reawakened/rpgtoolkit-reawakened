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

Close the remaining P2/P3 items on the [PR #5049 review checklist](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4950#issuecomment-7644892496). The Linux Close behavior has now failed the same observable assertion in two CI attempts, including a documentation-only PR; that is recurring evidence, not proof that ordinary users reproduce it or that product behavior is fine. Do not dismiss it as a test-only issue or hide it with retries before its priority is resolved.

## P2 — Normal

- [ ] Prove the Save shortcut invokes the registered Save action exactly once, in addition to persistence/readback coverage.
- [ ] Exercise a Selection action with an active board Selection context and verify its enabled state and single invocation.
- [ ] Establish and verify the intended snapshot retirement/recovery behavior after `render-process-gone`; do not claim crash recovery until demonstrated.
- [ ] Resolve the Ctrl/Cmd+W-from-Monaco boundary: verify the intended guarded-close behavior without overriding Monaco's shortcut ownership without evidence.

## P3 — Low, test/proof gaps; Close priority unresolved

- [ ] Exercise native OS accelerator delivery, not only Electron menu callback behavior.
- [ ] Drive the real top-frame IPC sender-authorization path in a test.
- [ ] Preserve the original assertion when `finishEditor` teardown also fails; verify error precedence.
- [ ] Investigate the repeated Linux Close behavior and settle its priority; do not classify it as test-infrastructure-only or assert the product is fine. On the first attempt of CI run [#48977074239](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48977074239), after the single File > Close dispatch and renderer receipt, the Game title remained visible; the failed-job rerun on the same SHA passed without source changes. On CI run [#48983924801](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48983924801) for documentation-only PR #5051 head `e79898cb9bf63d05a92c2c444eff04c2214afedf`, the `file.close` revision receipt at `tools/desktop/editor-menu.spec.ts:584` passed, but the Game-title count at line 585 again expected 0 and received 1 (14 locator polls). The runtime, desktop tests and workflow were byte-identical to base `fadf7a2e`; only this ticket's leaf/TOML changed. These are repeated test observations, not ordinary-user reproduction. Do not retry or suppress the failed click; investigate the behavior through an explicit reproduction that preserves the failure evidence, and if it reproduces in normal use, classify and fix it at its actual priority.
  - 2026-12-12, #5073: the renderer dropped any native menu click that named a revision it had already replaced while the newer snapshot was still crossing IPC, and the editor command adapter replaced every command object (Save included) whenever any control changed. A forced reproduction (main holds the renderer's publications, then Save is clicked) failed exactly like CI; the raw-bridge receipt still arrived. The Close miss above has the same signature (receipt seen, no effect). Re-check it against CI after #5073 merges before settling its priority; do not close it on this evidence alone.
- [ ] The unrelated board-journey assertion mismatch (expected “Journey chest,” observed “Object proof item”) is outside this story. Route it to that test's owning ticket if it recurs; do not expand the native-menu change to absorb it.

## Done when

Each P2 item has a direct, deterministic behavior proof or a documented evidence-based disposition. For the Close behavior, retain both failures and do not classify it as test-only or assert product success without evidence; an investigation must resolve whether it is a user-facing defect or an infrastructure/test issue without retrying away the failure. P3 test/proof gaps are corrected or have a documented evidence-based disposition. Any reproducible user-facing failure is reclassified and fixed at its actual priority.

## Context

PR #5049 delivered the native application menu for story #4950. Its independent code review at `ae99d3a26591cc742dfc1b3f20a43e5c2f061c9c` found no P0/P1. Final commit `b78b2c8d3c1bba1fb2d13f0c73a6d3a832512ed2` only finalized the story plan/review record. CI run [#48977074239](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48977074239) produced the first Close miss; its same-SHA failed-job rerun passed unchanged. CI run [#48983924801](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48983924801) on the documentation-only PR #5051 independently produced the same `Game title` count failure after a successful `file.close` revision receipt. The only changed files were this ticket leaf and `tickets.toml`; runtime/test/workflow were identical to base `fadf7a2e`. This recurrence is unresolved and is not evidence that the product works; no click retry should hide it. Issue #1761 remains open for installed-OS file-association proof.

## References

- Parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-desktop-shell/epic-desktop-shell.md
- PR #5049 review checklist and evidence — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4950#issuecomment-7644892496
- Exact-head CI and recurring Linux Close symptom — https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48983924801
- First Close symptom and same-SHA rerun evidence — https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48977074239
