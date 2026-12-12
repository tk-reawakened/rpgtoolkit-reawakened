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

Close the remaining P2/P3 behavior and proof gaps carried from the native-menu review checklist. Keep intermittent test observations classified as test-infra unless ordinary user behavior reproduces a product failure.

## Acceptance Criteria

Verify: Prove the Save shortcut runs once; exercise Selection with an active board; establish renderer-crash retirement/recovery and the Monaco close-shortcut boundary; test native accelerator delivery, top-frame sender authorization and teardown error precedence; preserve single-attempt tests for intermittent failures and route the unrelated board-journey mismatch to its owner only if it recurs.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-desktop-shell/epic-desktop-shell.md
