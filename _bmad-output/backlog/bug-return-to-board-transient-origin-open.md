---
id: 118
type: bug
title: "Return to board can be consumed by a transient origin reopen failure"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5167"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5167"
refined: false
hitl: false
risk: medium
severity: P3
---

# Return to board can be consumed by a transient origin reopen failure

## Description

When a linked-board return happens while its source editor is being saved and disposed, VS Code may refuse to reopen the source editor. The failed attempt is treated as a lost origin and consumes the return visit. If the source still exists after the save settles, the user cannot retry the return.

## Reproduction

1. In the VS Code host, open a game document and navigate to a linked board so Return to board is available.
2. Begin saving the source editor and dispose it before the save settles.
3. Invoke Return to board while the save is still pending, and let VS Code refuse to reopen the source editor.
4. Actual: the return visit is consumed as `origin-lost` and Return to board disappears, even if the source can be reopened after the save settles. Expected: a transient refusal must not lose the visit; the user can retry the return without opening a different document.

## Cause Hypothesis

The visit model consumes its entry for every failed host reopen. The VS Code adapter reports a generic failure when `vscode.open` rejects, so the model cannot distinguish a temporary save/disposal race from a permanently missing origin.

## Acceptance Criteria

1. **A transient reopen refusal preserves the return visit**
   **Given** a linked-board visit whose source is still available but cannot be reopened while a save is pending
   **When** the user attempts to return and the host refuses the open
   **Then** the attempt does not consume or retarget the visit, and the user can return to the same source after the save settles
2. **A permanently missing origin remains a safe refusal**
   **Given** the source document is confirmed missing
   **When** the user attempts to return
   **Then** the host does not open a different document, reports the refusal, and preserves the tested origin-lost cleanup behavior
3. **Tests cover both failure classes**
   **Given** the visit-return tests and VS Code host proof
   **When** they run
   **Then** a held save/disposal/reopen refusal proves retryability and a missing-origin test proves safe refusal and cleanup
4. **Or: no change is needed, with proof**
   **Given** the reported save/disposal race
   **When** the current VS Code host is tested
   **Then** the visit remains retryable or the report is mistaken, with the evidence recorded in Notes; this supersedes criteria 1–3

## Verify

Run the focused navigation model and VS Code host tests:

`node --test packages/editor-model/test/navigation.test.ts tools/editor-vscode-test/test/navigation-browser.test.ts tools/editor-vscode-test/test/navigation-vscode.test.ts`

## References

- Parent issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5113
- Review finding — https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/5166

## Notes

- Open question: Confirm the exact VS Code error signal and save/disposal timing; the review finding did not include a VS Code version or log.
- Assumption: The source remains reopenable after the save settles; the review finding did not verify its post-save state.
- Assumption: A confirmed permanent origin loss should retain the existing origin-lost cleanup; only transient failures should leave a return visit retryable.
- Risk: Changing failure classification could preserve unusable visits or reopen the wrong file; keep confirmed origin-lost cleanup and test the VS Code failure signal.
