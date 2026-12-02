---
title: 'Desktop SF2 continues after worklet SF3 decoder rejection'
type: 'bugfix'
ticket: '67'
created: '2026-12-02'
status: 'in-progress'
baseline_revision: 'f3b45df29372083b42ac1c31cb780ab7fca9378c'
route: 'oneshot'
route_source: 'auto'
risk: 'medium'
review: ''
review_source: ''
lenses_ran: []
review_loop_iteration: 0
context:
  - 'docs/spec/engine/runners.md'
  - 'docs/spec/engine/audio-media.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The packaged desktop player's audio probe observed zero SF2 output after a worklet SF3 decoder rejection once, although the same head passed on retry. The cause is unknown; unavailable audio backends and an audio-read timeout are not proof of causality.

**Approach:** Trace the packaged-player rejection and measurement path, then fix a proven production defect or improve the focused end-to-end proof so it fails on lost SF2 playback and preserves visible SF3 failure. Never suppress decoder errors or mask zero output.

</frozen-after-approval>

## Implementation Notes

`TkrPcmProcessor.handleWithoutDecoder` preserves uncompressed banks and reports `decoder.error` for rejected compressed banks; production decoder logic is unchanged. Independent offline production `PcmSink` rendering confirms the MIDI fixture has C4 at tick 0 and D4 at tick 960, while its 128-frame, 22,050-Hz SF2 sample has no loop mode and produces short bursts. The earlier page-ack-then-meter-request path could start 2,176 frames (~49 ms) after `play`: at that offset the first 24,000-frame window is silent despite positive full-capture energy, while capture starting at the play frame contains prompt PCM. This makes a measurement-start race plausible, not a proven decoder or production-audio failure. The packaged probe now arms the meter before play, acknowledges the worklet frame, and starts capture from the worklet `play` handler; it reports selected voice cursor/MIDI schedule at play and first nonzero output frame/sample/cursor. Acceptance retains the first-window energy gate and requires PCM onset within two render quanta plus positive energy over a full three-second capture. Decoder errors remain visible.

## Verification

**Commands:**
- `node --check` for the updated probe module, injected worklet meter, desktop probe, and test modules -- passed.
- `pnpm desktop:audio-probe:test` -- passed (8/8), including first-window miss, late onset, silence, missing meter reply, missing/out-of-order acknowledgement, and successful early onset.
- Direct ESM import of `tools/desktop/probe-csp.mjs` -- passed after correcting a stale renamed-export import found by CI.
- Perturbation check: removing the first-window energy guard made its dedicated test fail; restoring the guard returned the focused tests to green.
- Exact-head CI run `46896396555` for `4ceaafe532113fe3443eb6efddbb659a83186e0e` -- failed before the audio probe because of the stale helper import; corrected in `c0d07be71cdd6f746c0130f46e073621cd3b2c6c`. Fresh exact-head CI is pending.
- Earlier `pnpm desktop:input` failed before the decoder/audio probe because the decoder gate timed out while status remained `Starting live player…`; no audio result is claimed.
- Independent review and corrected-head CI are pending; issue stays open and this branch is diagnostic-only.
