---
id: 7
type: story
title: "Build the Apple-host compressed-audio proof collector"
parent: epic-runtime-audio-formats
covers: [CAP-12]
after: [3, 9.12]
hitl: false
risk: medium
---

# Build the Apple-host compressed-audio proof collector

## Description

Builds a proof-only collector for the existing compressed-audio sequence in the production player on macOS Safari and Capacitor iOS, reports actual host provenance and measured output, and does not change decoding or claim results from non-Apple hosts.

## Acceptance Criteria

Verify: On the existing Chromium live-player path, focused collector/report tests emit seven records for the unchanged formats/fixtures with source/package/player-build hashes, runtime-derived browser/app/OS/WebKit names and versions, each format's 30-tick header/ready lengths and actual loop or unsupported result, output sample rate, and four complete post-mix periods with per-period sample counts and RMS/max PCM errors; invalid Ogg returns `format.unsupported`, no played samples and silence. Negative tests reject mismatched identity/hash, user-supplied host labels, missing/short format rows or periods, wrong-source/silent PCM and absent unsupported data; Chromium/Playwright WebKit cannot satisfy an Apple row, and actual Safari/Capacitor iOS runs remain #3673 evidence.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-runtime-audio-formats/epic-runtime-audio-formats.md
- Plan — story-prove-compressed-audio-on-mobile-and-webkit-hosts-plan.md, Acceptance and Code Map
- Evidence — discovery/mobile-webkit-compressed-audio-evidence.md, Host matrix and evidence
- ADR 0044 — docs/adr/0044-media-import-contracts-and-tool-licensing.md, Question 1 (Hosts)
