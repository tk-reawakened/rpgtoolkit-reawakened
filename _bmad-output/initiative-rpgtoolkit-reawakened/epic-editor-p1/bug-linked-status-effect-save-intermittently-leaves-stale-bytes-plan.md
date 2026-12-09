---
title: "Linked status-effect save intermittently leaves stale bytes in VS Code browser test"
ticket: 31
status: done
baseline_revision: a12fa51d3dea8f57a40203356ccc49bc71ab423b
risk: medium
---

## Cause and fix

The test allowed a fixed number of event-loop turns after clicking Save and then read the file directly. The form awaits the document save; the browser adapter does not publish the bytes until the writer closes. Those event-loop turns are not a completion signal.

Hold the real adapter's write at `close` in the harness. Check that the old bytes remain and no success is reported while the write is held. Release the write, wait for the form's success receipt, compare the exact saved bytes, return to the move, then close and reopen the effect. No production behavior changed.

## Verification

- `pnpm --filter @tk-reawakened/editor-vscode-test typecheck:tests` passed.
- `node --test tools/editor-vscode-test/test/battle-data-browser.test.ts`: 5 passed. The linked case also passed three isolated runs, each under one second.
- Removing only the receipt wait through a temporary test loader made the exact persisted-byte comparison fail while the write was still completing. The loader changed no tracked files.

Merged in PR #3872 at `fa973dc4f08d8e92215288060c5cf507266f50c9` (2026-12-01).
