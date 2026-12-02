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

`TkrPcmProcessor.handleWithoutDecoder` preserves non-compressed bank messages and reports `decoder.error` for the rejected compressed bank; `probeDesktopCsp` already checks desktop error visibility and nonzero SF2 PCM before/after rejection. The historical Linux failure showed a running, advancing context and ready voice 2 but zero output in a 0.544-second post-rejection window; the retry passed. Do not claim ALSA/PulseAudio diagnostics caused the zero. Expanded the post-rejection measurement to a full three-second MIDI loop, preserving the positive-energy threshold, and meter timeouts now include requested frames and context state/time/rate for evidence if another failure occurs.

## Verification

**Commands:**
- `node --check packages/runner-web/test/worklet-decoder-probe.mjs` -- passed; syntax is valid.
- `pnpm desktop:input` -- failed before the desktop probe reached its audio checks: `the debugging socket failed before the Runtime.evaluate reply` (exit 1). No audio outcome is claimed from this run; exact-head CI remains required.
- Exact-head CI `desktop:input` on the draft PR -- expected: same packaged desktop probe passes with nonzero energy after a complete post-rejection loop.
