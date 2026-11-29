---
type: feature
title: "Rule media import contracts and tool licensing"
ticket: 11
status: draft
risk: high
---

## Scope

Prepare an owner decision packet in Proposed ADR 0044. The packet uses corrected audio playback evidence from #3669 and keeps F1/F2 and V1 pending until an explicit owner ruling. The separate video-proof worker reports passing disposable packaged playback probes from Chromium, Electron and an Android API 33 AVD; final report names and hashes are recorded in ADR 0044, and the evidence inventory/commands/CSP/metrics/frame hashes are locally preserved in `/tmp/tkr-video-proof.WrJNeE/proof/evidence-summary.json`. Earlier Chromium raw harness attempts remain preserved as failed artifacts; its corrected final report passes all 14 assertions. Review the complete handoff before any V1/profile decision; these probes do not establish live-player behavior or physical display/audio. Do not run hosts, choose a codec or tool, approve the ADR, change normative specs, or implement converters in this packet.

The owner decision checkpoint must answer:

1. Audio profile: retain F2's import-to-WAV policy, or consider Opus pass-through/authoring; if Opus, state exact container/stream/layout and target-host scope. Do not infer native playback from #3669's probe-adapter results.
2. Video profile: review the complete video-proof handoff. Disposable probes report package playback on Chromium, Electron and Android API 33, but are not live-player or physical-output proof. Preserve earlier failed Chromium harness attempts as raw audit artifacts and distinguish them from the corrected 14/14 passing report; decide V1 only after reviewing bounded evidence. Keep the contract pending unless the owner approves an explicitly bounded profile/host claim.
3. Source/recovery behavior: choose whether original media is kept outside the package, discarded, or otherwise handled without changing game logical names.
4. Provenance: decide whether conversion reports are required and their location/fields without changing package format.
5. Tool route: choose no route yet, an exact reviewed author-installed tool, or an exact G6-reviewed bundled tool. ADR 0012's FFmpeg MP4-export precedent does not decide this. The tested FFmpeg 9.0.1_1 build enabled GPL and is not an approved candidate; do not treat a different build as equivalent without evidence.
6. Host scope: choose only among routes supported by actual capability evidence (browser/VS Code web, local VS Code desktop, remote extension host, Electron); identify unsupported-operation behavior and any remaining proof needed.
7. Pending-spec status: explicitly say whether F2 can be ratified/revised now and keep V1 pending until the final independent video evidence is reviewed.

These are owner choices, not author recommendations. Any unanswered evidence, licensing, host, or contract question leaves the affected dependent story blocked. Existing issue dependencies remain subject to the ticket store; this packet does not promote implementation work to ready.

## Acceptance and verification

Proposed ADR 0044 and this plan are published as a review draft with evidence links and limitations. Confirm corrected #3669 audio evidence is accurately described; final video report names and hashes are correct; evidence inventory, commands, CSP, host metrics and frame hashes are available at the reported local path; earlier Chromium raw harness failures are preserved and not mislabeled, and the fresh browser report is reported as passing 14/14 assertions; all three hosts are attributed to disposable probes; and no live-player/physical-output support is claimed. Keep every choice explicitly for owner review. Do not amend normative specs or close #1752 until the owner answers and approves at the BMad checkpoint.

This is a decision/evidence story, not an implemented importer. Do not run browser, Electron, mobile, or other host tests as part of this packet.

## Prerequisites and handoff

Prerequisites recorded by the canonical plan: 11.1, 6.3 and 9.3; follow G1–G7, AD-18/19 and the shared platform-services contract. Corrected audio evidence is #3669. The video worker reports passing disposable packaged-probe playback on Chromium, Electron and Android API 33. The evidence inventory and full command/CSP/metrics/frame-hash report is at `/tmp/tkr-video-proof.WrJNeE/proof/evidence-summary.json`; final browser, Electron and Android reports are named in ADR 0044, with earlier Chromium failed harness attempts retained as audit artifacts. Do not claim live-player or physical-output proof or substitute #3470/audio evidence for video proof. After owner approval and normative contract updates, route implementation back through the canonical plans for 14.12 (#1753 audio), 14.13 (#1754 video), and 14.14 (#1755 integration/package export), keeping their separate audio/video providers and dependencies intact.
