---
type: feature
title: "Rule media import contracts and tool licensing"
ticket: 11
status: draft
risk: high
---

## Scope

Prepare an owner decision packet in Proposed ADR 0044. The owner decided Question 1 on 2026-11-29 (Option D): shipped games play Ogg Opus, Ogg Vorbis, MP3 and FLAC natively from the original bytes through the host's decoder, with `lengthTicks` read from file headers in `core`; WAV and MIDI are unchanged; identical decoded samples across hosts are not a requirement. F1/F2 in `docs/spec/engine/audio-media.md` are amended to match. Video remains a separate pending question; disposable probe results and archive details are recorded in ADR 0044.

The owner decision checkpoint must answer:

1. **Audio profile (decided 2026-11-29):** see ADR 0044 Question 1 for the format table, length rules, host matrix and remaining per-codec checks, which belong to the provider tickets.
2. **Video profile:** review the complete video-proof handoff. Disposable probes report package playback on Chromium, Electron and Android API 33, but are not live-player or physical-output proof. The initial Chromium harness false negative was resolved by correcting harness assertions; preserve and distinguish those earlier failed reports from the corrected final 14/14 pass. Decide V1 only after reviewing bounded evidence. Keep the contract pending unless the owner approves an explicitly bounded profile/host claim.
3. Source/recovery behavior: choose whether original media is kept outside the package, discarded, or otherwise handled without changing game logical names.
4. Provenance: decide whether conversion reports are required and their location/fields without changing package format.
5. Tool route: choose no route yet, an exact reviewed author-installed tool, or an exact G6-reviewed bundled tool. ADR 0012's FFmpeg MP4-export precedent does not decide this. The tested FFmpeg 9.0.1_1 build enabled GPL and is not an approved candidate; do not treat a different build as equivalent without evidence.
6. Host scope: choose only among routes supported by actual capability evidence for the go-live hosts (browser editor, Electron); identify unsupported-operation behavior and any remaining proof needed. Under ADR 0049 the VS Code routes (web, local desktop, remote extension host) are post-go-live Phase 2 and are not part of this decision.
7. **Pending-spec status:** F1's compressed-audio row and F2 are amended by the Question 1 decision; the rest of F1 and V1 stay pending.

The owner has answered Question 1; video, source/recovery, provenance, tool route and host scope remain open choices. No dependent implementation is promoted to ready. Existing issue dependencies remain subject to the ticket store.

## Acceptance and verification

Proposed ADR 0044 records the Question 1 decision, and F1/F2 match it. The remaining questions stay open with the disposable video evidence, resolved harness false negative, and no live-player/physical-output claims. Do not close #1752 until the remaining owner decisions are made.

This is a decision/evidence story, not an implemented importer. Do not run browser, Electron, mobile, or other host tests as part of this packet.

## Prerequisites and handoff

Prerequisites recorded by the canonical plan: 11.1, 6.3 and 9.3; follow G1–G7, AD-18/19 and the shared platform-services contract. Corrected audio evidence is #3669. The separate video proof reports passing disposable packaged-probe playback on Chromium, Electron and Android API 33 (14/14, 14/14 and 9/9 assertions). Its verified evidence archive is `~/projects/rpgtoolkit-reawakened-raw-evidence/packaged-video-proof-43c03303/proof.tar.gz` (SHA-256 `ae4c43cf2a764c810d74dd163d6e37ac66e2bb2d697f139de0770b68853f6245`; sidecar `proof.tar.gz.sha256`); the detailed `evidence-summary.json` is inside. Earlier Chromium failed harness attempts remain audit artifacts; the initial false negative was resolved by correcting the harness. Do not claim live-player or physical-output proof or substitute #3470/audio evidence for video proof. After owner approval and normative contract updates, route implementation through the canonical ticket dependencies; no implementation starts from this packet.
