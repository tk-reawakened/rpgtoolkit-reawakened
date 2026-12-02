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

`TkrPcmProcessor.handleWithoutDecoder` preserves uncompressed banks and reports `decoder.error` for rejected compressed banks; production decoder logic is unchanged. Independent offline production `PcmSink` rendering confirms the MIDI fixture has C4 at tick 0 and D4 at tick 960, while its 128-frame, 22,050-Hz SF2 sample has no loop mode and produces short bursts. The earlier page-ack-then-meter-request path could start 2,176 frames (~49 ms) after `play`: at that offset the first 24,000-frame window is silent despite positive full-capture energy, while capture starting at the play frame contains prompt PCM. This makes a measurement-start race plausible, not a proven decoder or production-audio failure. The packaged probe arms the meter for voice 2 before play, acknowledges the worklet frame and starts capture from the worklet `play` handler; it reports the selected voice cursor/MIDI schedule at play and first nonzero output frame/sample/cursor. The meter marks the capture invalid unless voice 2 is the only active voice through every captured block. Acceptance retains the first-window energy gate and requires capture to start exactly at the play marker, onset within two render quanta and inside the measured interval, and positive energy over a full three-second capture. Decoder errors remain visible.

## Verification

**Commands:**
- `node --check` for the updated injected meter, probe module, desktop probe, and test modules -- passed.
- `pnpm desktop:audio-probe:test` -- passed (14/14), covering first-window miss, late onset, outside-capture onset, late capture start, silence, real meter timeout, missing/out-of-order acknowledgement, mixed voices, page-decoder states, and early isolated onset.
- `pnpm exec eslint` over all changed probe modules -- passed; direct ESM import of `tools/desktop/probe-csp.mjs` -- passed.
- Perturbation check: removing the first-window energy guard made its dedicated test fail; restoring the guard returned the focused suite to green.
- Exact-head CI run `46896920494` for `c0d07be71cdd6f746c0130f46e073621cd3b2c6c` -- failed lint because the shared verdict helper crossed the runner-web/desktop package boundary. The helper and its tests have since moved into `tools/desktop`; final-head CI remains pending.
- Earlier `pnpm desktop:input` failed before the decoder/audio probe because the decoder gate timed out while status remained `Starting live player…`; no audio result is claimed.
- Independent review and final-head CI are pending; issue stays open and this branch is diagnostic-only.
