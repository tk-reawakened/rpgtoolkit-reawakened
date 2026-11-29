---
type: feature
title: "Rule media import contracts and tool licensing"
ticket: 11
status: draft
risk: high
---

## Scope

Prepare an owner decision packet in Proposed ADR 0044. The owner confirmed Q1 direction on 2026-11-29: pursue native Ogg Opus game audio to reduce shipped size for long recorded tracks where authors do not want MIDI, keep WAV and MIDI unchanged, and pass admitted Opus through byte-for-byte. This supersedes the prior WAV-only recommendation, but is not approval of an exact profile or full ADR; F1/F2 and other decisions remain pending. Advertised support is gated on live-player proof, deterministic trim/timing/seek/loop, and memory/startup budget evidence. Do not imply mandatory streaming, external codec, automatic lossy default, or approved host scope. Video remains a separate pending question; disposable probe results and archive details are recorded in ADR 0044.

The owner decision checkpoint must answer:

1. **Audio direction (owner-confirmed 2026-11-29):** pursue native Ogg Opus game audio for long recorded tracks where authors do not want MIDI; retain WAV and MIDI unchanged and pass admitted Opus through byte-for-byte. This supersedes the prior WAV-only recommendation, but does not approve the exact profile or revise/ratify F1/F2. Advertised support remains gated on live-player proof, deterministic trim/timing/seek/loop, and memory/startup budget evidence. No mandatory streaming, external codec, automatic lossy default or host scope is approved.
2. **Video profile:** review the complete video-proof handoff. Disposable probes report package playback on Chromium, Electron and Android API 33, but are not live-player or physical-output proof. The initial Chromium harness false negative was resolved by correcting harness assertions; preserve and distinguish those earlier failed reports from the corrected final 14/14 pass. Decide V1 only after reviewing bounded evidence. Keep the contract pending unless the owner approves an explicitly bounded profile/host claim.
3. Source/recovery behavior: choose whether original media is kept outside the package, discarded, or otherwise handled without changing game logical names.
4. Provenance: decide whether conversion reports are required and their location/fields without changing package format.
5. Tool route: choose no route yet, an exact reviewed author-installed tool, or an exact G6-reviewed bundled tool. ADR 0012's FFmpeg MP4-export precedent does not decide this. The tested FFmpeg 9.0.1_1 build enabled GPL and is not an approved candidate; do not treat a different build as equivalent without evidence.
6. Host scope: choose only among routes supported by actual capability evidence (browser/VS Code web, local VS Code desktop, remote extension host, Electron); identify unsupported-operation behavior and any remaining proof needed.
7. **Pending-spec status:** keep F1/F2 and V1 pending. The Q1 direction is not exact-profile approval, full-ADR approval, or authorization to implement/advertise support.

The owner has answered only the Q1 direction described above; exact profile, F1/F2, video, source/recovery, provenance, tool route and host scope remain open choices. No dependent implementation is promoted to ready. Existing issue dependencies remain subject to the ticket store.

## Acceptance and verification

Proposed ADR 0044 and this plan are published as a review draft with the limited owner-approved Q1 direction and evidence boundaries. Confirm WAV/MIDI unchanged, byte-for-byte passthrough for admitted Opus, and the long-recorded-track rationale; confirm no exact profile/F1/F2 or other question is implied approved; verify live-player, deterministic trim/timing/seek/loop and memory/startup gates remain explicit; retain the disposable video evidence, resolved harness false negative, and no live-player/physical-output claims. Do not amend normative specs, authorize implementation/advertised support, or close #1752 until remaining owner decisions and evidence gates are resolved.

This is a decision/evidence story, not an implemented importer. Do not run browser, Electron, mobile, or other host tests as part of this packet.

## Prerequisites and handoff

Prerequisites recorded by the canonical plan: 11.1, 6.3 and 9.3; follow G1–G7, AD-18/19 and the shared platform-services contract. Corrected audio evidence is #3669. The separate video proof reports passing disposable packaged-probe playback on Chromium, Electron and Android API 33 (14/14, 14/14 and 9/9 assertions). Its verified evidence archive is `~/projects/rpgtoolkit-reawakened-raw-evidence/packaged-video-proof-43c03303/proof.tar.gz` (SHA-256 `ae4c43cf2a764c810d74dd163d6e37ac66e2bb2d697f139de0770b68853f6245`; sidecar `proof.tar.gz.sha256`); the detailed `evidence-summary.json` is inside. Earlier Chromium failed harness attempts remain audit artifacts; the initial false negative was resolved by correcting the harness. Do not claim live-player or physical-output proof or substitute #3470/audio evidence for video proof. After owner approval and normative contract updates, route implementation through the canonical ticket dependencies; no implementation starts from this packet.
