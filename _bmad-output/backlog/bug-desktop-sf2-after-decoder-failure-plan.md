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

`TkrPcmProcessor.handleWithoutDecoder` preserves uncompressed banks and reports `decoder.error` for rejected compressed banks; production decoder logic is unchanged. The historical Linux failure showed a running, advancing context and a ready voice but zero output in the first 24,000 frames (~0.544 seconds), while the retry passed; its cause remains unproven. The packaged probe now reports first-window and full-three-second energies from the same uninterrupted capture, plus the worklet frame at which it handled `play`, the capture start/end frames, and the play-to-capture frame gap. A deterministic meter control emits silence for the first 24,000 frames then a known signal, proving late signal and full-window energy are distinguished; the original positive-energy threshold remains.

## Verification

**Commands:**
- `node --check` for the probe module, injected worklet meter and desktop probe -- passed.
- `node --test packages/runner-web/test/worklet-decoder-meter.test.mjs` -- passed (1/1), proving first-window/later-window separation, the silent negative, and worklet play-frame instrumentation.
- `pnpm desktop:input` (first isolated attempt) -- failed before audio evaluation: `the debugging socket failed before the Runtime.evaluate reply` (exit 1).
- Updated `pnpm desktop:input` -- failed before the decoder/audio probe: the gate timed out while status remained `Starting live player…` and `window.__live` stayed unset. No audio outcome is claimed from this run.
- Exact-head CI and fresh independent review -- pending; issue stays open and this branch is diagnostic-only.
