---
id: 72
type: bug
title: "Host conformance returns before a disk-version choice finishes"
parent: none
covers: []
after: []
tracker_id: "#4053"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4053"
assignee: ""
refined: true
hitl: false
risk: medium
severity: P2
---

# Host conformance returns before a disk-version choice finishes

## Description

The host conformance suite can report that choosing the disk's version left the local version in place, blocking unrelated pull requests. The choice is asynchronous while the editor keeps the local version in history; the test must wait for that choice to finish before checking what the view shows.

## Reproduction

1. Run `node --test tools/editor-vscode-test/test/host-conformance.test.ts` on a dirty browser-host document after another program changes its file.
2. Choose **Use the version on disk** while the editor's history write is still pending.
3. The CI failure reported `the disk’s version is loaded by choice: expected "Theirs", got "Mine"` at `tools/editor-vscode-test/conformance/suite.ts:508`. The expected result is that the choice completes, the view shows `Theirs`, the document is clean, and the external file was never overwritten.

## Cause Hypothesis

The conformance view adapter dispatches the conflict button but does not await its asynchronous `resolveConflict` operation. Its fixed event-loop settling rounds can finish while the document is still preserving unsaved work in history, so the assertion reads the old view value.

## Acceptance Criteria

1. **A disk-version choice completes before the conformance action returns.**
   **Given** a dirty browser-host document, a changed file on disk, and a held history write
   **When** the user chooses **Use the version on disk**
   **Then** the action remains pending while history is held; local edits and external bytes remain intact; after history completes, the view shows the disk version and the document is clean
2. **Tests cover the condition found and fixed.**
   **Given** the host conformance suite
   **When** it runs the held-history conflict regression
   **Then** the regression fails if the action returns before its async completion and passes when it waits for completion, without weakening the existing disk-safety assertions
3. **Or: no change is needed, with proof.**
   **Given** the held-history reproduction
   **When** it is run on the current code
   **Then** the action already waits for completion and preserves both versions, with exact test evidence recorded in Notes; this supersedes 1 and 2

## References

- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4053
- failure — CI run https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/47199345037, job 144586595105

## Notes

- The failed job ran while PR #4035 was being checked; that PR changes an unrelated audio test. This ticket isolates the conflict-choice conformance failure from that CI run.
