---
type: feature
title: "Rule media import contracts and tool licensing"
ticket: 11
status: draft
risk: high
---

## Scope

Prepare an owner decision packet in Proposed ADR 0044. The packet uses corrected audio playback evidence from #3669 and keeps F1/F2 and V1 pending until an explicit owner ruling. The separate video-proof worker reports passing disposable packaged playback probes from Chromium, Electron and an Android API 33 AVD; Chromium/Electron pass 14/14 assertions and Android passes 9/9. Final report names, hashes and limits are in ADR 0044. The verified evidence archive is `~/projects/rpgtoolkit-reawakened-raw-evidence/packaged-video-proof-43c03303/proof.tar.gz` (SHA-256 `ae4c43cf2a764c810d74dd163d6e37ac66e2bb2d697f139de0770b68853f6245`; sidecar `proof.tar.gz.sha256`); its included `evidence-summary.json` records the detailed inventory. Earlier Chromium raw harness attempts remain preserved; the initial false negative was resolved by correcting harness event shape/order and frame-property assertions, not by changing the product. This proves disposable probe behavior only, not live V1 support or physical output. Review the complete handoff before any V1/profile decision.

The owner decision checkpoint must answer:

1. Audio profile: retain F2's import-to-WAV policy, or consider Opus pass-through/authoring; if Opus, state exact container/stream/layout and target-host scope. Do not infer native playback from #3669's probe-adapter results.
2. **Video profile:** review the complete video-proof handoff. Disposable probes report package playback on Chromium, Electron and Android API 33, but are not live-player or physical-output proof. The initial Chromium harness false negative was resolved by correcting harness assertions; preserve and distinguish those earlier failed reports from the corrected final 14/14 pass. Decide V1 only after reviewing bounded evidence. Keep the contract pending unless the owner approves an explicitly bounded profile/host claim.
3. Source/recovery behavior: choose whether original media is kept outside the package, discarded, or otherwise handled without changing game logical names.
4. Provenance: decide whether conversion reports are required and their location/fields without changing package format.
5. Tool route: choose no route yet, an exact reviewed author-installed tool, or an exact G6-reviewed bundled tool. ADR 0012's FFmpeg MP4-export precedent does not decide this. The tested FFmpeg 9.0.1_1 build enabled GPL and is not an approved candidate; do not treat a different build as equivalent without evidence.
6. Host scope: choose only among routes supported by actual capability evidence (browser/VS Code web, local VS Code desktop, remote extension host, Electron); identify unsupported-operation behavior and any remaining proof needed.
7. Pending-spec status: explicitly say whether F2 can be ratified/revised now and keep V1 pending until the final independent video evidence is reviewed.

These are owner choices, not author recommendations. Any unanswered evidence, licensing, host, or contract question leaves the affected dependent story blocked. Existing issue dependencies remain subject to the ticket store; this packet does not promote implementation work to ready.

## Acceptance and verification

Proposed ADR 0044 and this plan are published as a review draft with evidence links and limitations. Confirm corrected #3669 audio evidence is accurately described; video probe hashes and limits are correct; the verified evidence archive and sidecar checksum are linked in the ADR; earlier Chromium raw harness failures are preserved and accurately described as a resolved harness false negative, not product failure; final Chromium/Electron reports pass 14/14 and Android passes 9/9; all hosts are attributed to disposable probes; and no live-player/physical-output support is claimed. Keep every choice explicitly for owner review. Do not amend normative specs or close #1752 until the owner answers and approves at the BMad checkpoint.

This is a decision/evidence story, not an implemented importer. Do not run browser, Electron, mobile, or other host tests as part of this packet.

## Prerequisites and handoff

Prerequisites recorded by the canonical plan: 11.1, 6.3 and 9.3; follow G1–G7, AD-18/19 and the shared platform-services contract. Corrected audio evidence is #3669. The separate video proof reports passing disposable packaged-probe playback on Chromium, Electron and Android API 33 (14/14, 14/14 and 9/9 assertions). Its verified evidence archive is `~/projects/rpgtoolkit-reawakened-raw-evidence/packaged-video-proof-43c03303/proof.tar.gz` (SHA-256 `ae4c43cf2a764c810d74dd163d6e37ac66e2bb2d697f139de0770b68853f6245`; sidecar `proof.tar.gz.sha256`); the detailed `evidence-summary.json` is inside. Earlier Chromium failed harness attempts remain audit artifacts; the initial false negative was resolved by correcting the harness. Do not claim live-player or physical-output proof or substitute #3470/audio evidence for video proof. After owner approval and normative contract updates, route implementation through the canonical ticket dependencies; no implementation starts from this packet.
