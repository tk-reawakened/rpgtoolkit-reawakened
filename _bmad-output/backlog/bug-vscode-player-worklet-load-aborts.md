---
id: 68
type: bug
title: "VS Code player falls back when AudioWorklet module loading aborts"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#3706"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3706"
refined: false
hitl: false
risk: medium
severity: P2
---

# VS Code player falls back when AudioWorklet module loading aborts

## Description

The real VS Code player webview has rejected its shipped AudioWorklet module and fallen back to ScriptProcessorNode. Playback through the fallback is not evidence that the worklet loaded successfully.

## Reproduction

1. Inspect the real VS Code webview evidence linked from issue #3706 and run the focused player-host proof on a supported current host.
2. The shipped worklet URL is fetchable, but `AudioWorklet.addModule` reports `AbortError`; the player uses its ScriptProcessorNode fallback.
3. Expected: the production worklet loads and plays through the player, or an established host limitation is recorded with evidence.

## Cause Hypothesis

Unknown. The recorded failure did not include a CSP violation. Do not widen script origins or change the content security policy without evidence and an authorized decision.

## Acceptance Criteria

1. A real VS Code player webview loads the shipped production worklet and plays the documented audio path, or an independently verified host limitation explains why the existing fallback is required.
2. Focused tests fail on the identified defect and pass on its fix; the existing fallback remains covered.
3. Alternatively, if current behavior is already correct, record evidence sufficient to explain the observed failure and prove no code change is needed.

## References

- Issue and host evidence — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3706
- WebAssembly and CSP policy — `docs/adr/0047-players-and-editor-webviews-allow-bundled-webassembly.md`
- Runner specification — `docs/spec/engine/runners.md#csp-and-banks`
