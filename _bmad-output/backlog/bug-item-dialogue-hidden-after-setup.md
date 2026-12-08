---
id: 84
type: bug
title: "Dialogue opened by an item thread as scene setup finishes is immediately hidden"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#3115"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3115"
refined: true
hitl: false
risk: low
severity: P2
---

# Dialogue opened by an item thread as scene setup finishes is immediately hidden

## Description

A board-test scene whose setup program finishes in the same tick that an item thread opens a message and parks on `Wait` records the dialogue text but leaves the window invisible. The connected-authoring capture showed `state.ui.message.text` as the authored line while `state.ui.message.visible` was `false`, so the player saw no prompt even though the item thread owned the input wait.

## Reproduction

- A scene with a placed item whose multitask program runs `mwin("CONNECTED PARALLEL OLD")` and then `wait()`.
- The blocking scene-setup program finishes in the same `threads` phase, after which the item thread takes its first slice and parks on the key wait.
- `onBlockingThreadFinished` then hid the message window unconditionally, even though the item thread had just opened it and still owned the global input wait.

## Cause

`onBlockingThreadFinished` in `packages/core/src/engine/engine.ts` hid the message window and cleared the modal whenever the last blocking thread finished. It did not distinguish a window the program itself opened from a prompt a background thread opened later in the same phase. The composition rule already shows the window when the global block is an `input.key` wait (`docs/spec/engine/main-loop-and-startup.md#reawakened-script-surface-lifecycle`), so the cleanup contradicted the specified background-prompt behaviour (#1926).

## Acceptance Criteria

1. **A background prompt survives the setup tick**
   **Given** an item thread opens a message and parks in its global key wait
   **When** the blocking scene-setup program ends in the same `threads` phase
   **Then** the message stays visible and is composed above the board for the duration of the wait.
2. **A program's own window still hides**
   **Given** an outermost program opens a message and ends
   **When** an unrelated background thread is already parked in a key wait
   **Then** the program's window is hidden and is not composed over the board.
3. **Ordinary cleanup is unchanged**
   **Given** no background prompt owns the window
   **When** an outermost program ends
   **Then** its final screen is retained and the message window is hidden exactly as before.

## References

- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3115
- contract — `docs/spec/engine/main-loop-and-startup.md#reawakened-script-surface-lifecycle`
- implementation — `packages/core/src/engine/engine.ts` (`onBlockingThreadFinished`, UI effect owner tracking)
- regression — `packages/core/test/script-surface-lifecycle.test.ts`
- related — #1926 (background prompts during a key wait), #1186 (final program screen retention)

## Notes

- Decision (2026-12-06): record which background threads opened the message window, and keep the window visible only when such a thread is still parked in an `input.key` wait. A window opened by the outermost program or the engine is not attributed to a background thread.
- The program's final screen is still committed and retained for the rest of the ending tick; the next board frame replaces it, matching the existing lifecycle.
