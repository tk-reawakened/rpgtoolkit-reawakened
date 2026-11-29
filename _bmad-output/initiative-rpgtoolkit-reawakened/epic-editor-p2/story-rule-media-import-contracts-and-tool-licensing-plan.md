---
type: feature
title: "Rule media import contracts and tool licensing"
ticket: 11
status: draft
risk: high
---

## Scope

Prepare an owner decision packet in Proposed ADR 0044. The packet uses corrected audio playback evidence from #3669, keeps the existing F1/F2 and V1 contracts pending until an explicit owner ruling, and records video playback as a separate evidence gap. Video proof is being handled independently; review its artifacts before making any V1/profile decision. Do not run hosts, choose a codec or tool, approve the ADR, change normative specs, or implement converters in this packet.

The owner decision checkpoint must answer:

1. Audio profile: retain F2's import-to-WAV policy, or consider Opus pass-through/authoring; if Opus, state exact container/stream/layout and target-host scope. Do not infer native playback from #3669's probe-adapter results.
2. Video profile: leave V1 pending until successful packaged WebM/VP9/Opus playback evidence is reviewed, or specify a different explicitly evidenced target. Audio results are not video evidence.
3. Source/recovery behavior: choose whether original media is kept outside the package, discarded, or otherwise handled without changing game logical names.
4. Provenance: decide whether conversion reports are required and their location/fields without changing package format.
5. Tool route: choose no route yet, an exact reviewed author-installed tool, or an exact G6-reviewed bundled tool. ADR 0012's FFmpeg MP4-export precedent does not decide this. The tested FFmpeg 9.0.1_1 build enabled GPL and is not an approved candidate; do not treat a different build as equivalent without evidence.
6. Host scope: choose only among routes supported by actual capability evidence (browser/VS Code web, local VS Code desktop, remote extension host, Electron); identify unsupported-operation behavior and any remaining proof needed.
7. Pending-spec status: explicitly say whether F2 can be ratified/revised now and keep V1 pending until its independent video evidence is reviewed.

These are owner choices, not author recommendations. Any unanswered evidence, licensing, host, or contract question leaves the affected dependent story blocked. Existing issue dependencies remain subject to the ticket store; this packet does not promote implementation work to ready.

## Acceptance and verification

Proposed ADR 0044 and this plan are published as a review draft with evidence links and limitations. Confirm the corrected #3669 report is accurately described, the separate video proof is not falsely claimed complete, and each choice above remains explicitly for owner review. Do not amend normative specs or close #1752 until the owner answers and approves at the BMad checkpoint.

This is a decision/evidence story, not an implemented importer. Do not run browser, Electron, mobile, or other host tests as part of this packet.

## Prerequisites and handoff

Prerequisites recorded by the canonical plan: 11.1, 6.3 and 9.3; follow G1–G7, AD-18/19 and the shared platform-services contract. Corrected audio evidence is #3669. Packaged-video playback proof is a separate handoff and remains required before ratifying V1; do not substitute #3470 or other audio evidence for it. After owner approval and normative contract updates, route implementation back through the canonical plans for 14.12 (#1753 audio), 14.13 (#1754 video), and 14.14 (#1755 integration/package export), keeping their separate audio/video providers and dependencies intact.
