---
id: 67
type: bug
title: "Desktop player cannot play SF2 when bundled SF3 decoder initialization is blocked"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#3740"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3740"
refined: false
hitl: false
risk: medium
severity: P2
---

# Desktop player cannot play SF2 when bundled SF3 decoder initialization is blocked

## Description

A desktop player must keep playing SF2 music when its bundled SF3 decoder fails. A Linux CI probe observed no SF2 output after decoder rejection, although it measured audio beforehand. The same head passed on retry; the cause of the failed measurement is not established.

## Reproduction

1. Inspect PR #3876 head `b35f4dedac705f4a66be23cb65d931a11e4b7f6a`, CI run 46785815938, Linux desktop job 143135463411.
2. The production audio probe reported SF2 energy 55.94 before the worklet decoder rejected and zero afterward, while the page decoder remained pending. It failed with `SF2 production PCM did not play after the rendering worklet decoder rejected while the page decoder remained pending`.
3. Retry job 143140622619 on the same head measured post-rejection energy 19.429813741357066 and passed.

## Cause Hypothesis

Unknown. The failed job reported unavailable PulseAudio, ALSA fallback and an audio-read timeout, but those messages do not establish the cause of the zero capture. The code or measurement path may also contribute.

## Acceptance Criteria

1. When the rendering worklet decoder rejects while the page decoder remains pending, a packaged desktop player continues playing SF2 and reports unavailable SF3 without blocking the game.
2. Focused tests detect the condition found and fail if the corrected behavior is removed; related failure paths changed by the fix remain covered.
3. Alternatively, if current behavior is already correct, record evidence sufficient to explain the observed failure and prove no code change is needed.

## References

- Issue and reproduction — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3740
- Failed run — https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/46785815938/job/143135463411
- Runner specification — `docs/spec/engine/runners.md#csp-and-banks`
