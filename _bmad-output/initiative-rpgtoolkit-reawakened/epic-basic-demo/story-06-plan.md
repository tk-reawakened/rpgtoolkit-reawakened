---
type: feature
title: "Deliver cleared music sound and title elements"
ticket: 6
status: in-progress
risk: medium
---

# Deliver cleared music sound and title elements

## Goal

Produce the eight cues, eighteen effects and editable original title elements, preserving the approved direction while clearing or replacing material excluded from the CC0 archive.

## Acceptance

All release assets have verified source and CC0 records, audible loop and level checks in the shipped audio path, and no reference MP4 or uncleared stem arrangement enters a release pack.

The [production contract](../../../docs/design/basic-demo/starter-contract.md) is binding for this story's part of E1–E6. Do not reduce the manifest, substitute a fake screen, infer licence clearance, or bypass an unfinished provider to claim completion.

## Ownership and handoff

Own music/sound/title-element sources and rights records plus its per-family manifest; exclude archived reference media from release.

## Prerequisites

The entry's exact `after` list is authoritative. Rebaseline providers before starting; an in-review prerequisite is not permission to merge its consumer ahead of the actual provider. The [inception proposal](discovery/inception-proposal.md) records provider evidence and conditional host checks.

## Verification approach

Use focused tests of the changed behaviour and callers, authored data from the contract, and paced real-host proofs for changed UI. Every new test stays under the one-second rule or records the required exception. For high-risk file/state changes, independent review and failure-path host proof are the additional gate. No test or host proof has run for this unimplemented story.

## Design authority

Jensen authorized autonomous recommendations, design decisions, publication and reviewed merges during inception. No creative approval checkpoint is pending; unavailable credentials, reuse rights or genuinely unsupported provider contracts remain explicit blockers, not permission for a fallback.

## Delivery

**Superseded by owner rulings (2026-12-05):** the approved title screen and its audio are Jensen's existing creative decisions and the source of truth — the top rainbow must remain exactly as supplied and the chosen audio must be preserved. The procedural title elements and the substitute `title.mid` committed here are studies, **not** the delivery; do not merge them as such. The faithful path (use the supplied still and MP4, the approved audio and the supplied MIDI directly) is under investigation in this draft: the engine renders the supplied MIDI through TK-16 in 122.65 s against the approved recording's 123.15 s with a 0.815 loudness-envelope correlation, the MP4's top rainbow provably animates (frames differ by 61-73 levels in those rows), and the still is 1254x1254 with its menu already drawn. Rebuild this draft around those files before any review of the title.

In review: [PR #4553](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4553) (branch `feat/4384-starter-audio-title`, base `14fd5f8cc`). Assets, sources, per-family manifest and rights record are in [`media/basic-demo/music-sound-title/`](../../../media/basic-demo/music-sound-title/README.md); checks and their measurements are in that README. Open items before this story is finished: nobody has listened to the cues yet (levels and loops are measured, not heard), and the Anthropic output-ownership terms for this session's account are unconfirmed. The pull request is held as a draft: the music cues and sound effects are finished for review, but the title elements are a procedural **working drawing, not approved art** — they do not yet match the approved keygen reference in weight, gloss and composition and have not been visually reviewed (owner correction, 2026-12-05). Investigated 2026-12-05: the only AI tooling here is the Gemini CLI, whose `models list` offers text models only — no image model, no OpenAI image tool, no API credential; every earlier Epic 33 image came from Jensen's own OpenAI/Gemini chats as supplied files. The approved still is also outside CC0, so a reference-matching pass needs an out-of-band generation and review by Jensen, or an explicit decision to ship a procedural style. Independent review and merge remain with the parent. Authoring these loops exposed a spec gap — the MIDI loop restart cuts sounding release tails — filed as [#4555](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4555); the shipped cues avoid it by design.
