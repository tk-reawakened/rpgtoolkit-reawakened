---
type: feature
title: "Deliver cleared music sound and title elements"
ticket: 6
status: draft
risk: medium
---

# Deliver cleared music sound and title elements

## Goal

Deliver the eight cues and eighteen effects while preserving the already-chosen title audio and artwork. Use existing artwork rather than generating substitutes; additional art may follow the same designs where needed.

## Acceptance

All release assets have verified source and applicable rights records, audible loop and level checks in the shipped audio path, and no uncleared material enters a release pack. Preserve the approved title audio and the exact upper rainbow artwork; unresolved rights block the affected use, not license a replacement.

The [production contract](../../../docs/design/basic-demo/starter-contract.md) is binding for this story's part of E1–E6. Do not reduce the manifest, substitute a fake screen, infer licence clearance, or bypass an unfinished provider to claim completion.

## Ownership and handoff

Own music/sound/title-element sources and rights records plus the per-family manifest. Verify the approved assets' source terms before release; do not silently replace the owner's chosen title or audio.

## Prerequisites

The entry's exact `after` list is authoritative. Rebaseline providers before starting; an in-review prerequisite is not permission to merge its consumer ahead of the actual provider. The [inception proposal](discovery/inception-proposal.md) records provider evidence and conditional host checks.

## Verification approach

Use focused tests of the changed behaviour and callers, authored data from the contract, and paced real-host proofs for changed UI. Every new test stays under the one-second rule or records the required exception. For high-risk file/state changes, independent review and failure-path host proof are the additional gate. No test or host proof has run for this unimplemented story.

## Design authority

Jensen authorized autonomous recommendations, design decisions, publication and reviewed merges during inception. No creative approval checkpoint is pending; unavailable credentials, reuse rights or genuinely unsupported provider contracts remain explicit blockers, not permission for a fallback.

## Delivery notes (2026-12-05)

The owner ruled that the approved title screen and its music are existing creative decisions: the top rainbow must remain exactly as supplied and the chosen audio preserved. Accordingly, **no procedural title elements and no substitute `Media/music/title.mid` are to be merged as the delivery**; the title itself ships from the supplied assets in [`basic-demo-title`](../../../content/basic-demo/title/pack.json) (story 33.7, [title contract](../../../docs/design/basic-demo/title-contract.md)).

Draft [PR #4553](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4553) is reconciled here without being merged: its seven non-title music cues (town, woodland, interior, dungeon, battle, boss, victory) and eighteen effects are preserved as the released pack [`starter-audio`](../../../content/library/starter-audio/pack.json), regenerated from the same scripts in [`tools/content/starter-audio`](../../../tools/content/starter-audio/README.md) and byte-identical to that draft's files. The cues are authored notes and chords, the effects are synthesized without samples, and Anthropic's consumer and commercial terms assign Anthropic's interest, if any, to the user; the project's existing dedication covers the pack, with the exact account route recorded as unverified rather than treated as a restriction; its title elements and `title.mid` are studies and do not stand in for the owner's audio. The title itself ships in [`basic-demo-title`](../../../content/basic-demo/title/pack.json) (story 33.7).

Proven: `tools/content/test/starter-audio.test.mjs` holds the pack to a rebuild, the inventory (seven original cues, the owner's title theme from the 2026-12-07 note below, eighteen effects), the excluded composed title study and every file's source, licence and decodable length; `tools/editor-vscode-test/test/starter-audio.test.ts` plays a cue and an effect through the stock `mediaplay` path in a real game and reads the engine's own track state and length. The levels are the ones measured in #4553 (`gains.mjs`), and the files are unchanged, so those measurements still describe these bytes.

Offering the pack in the wizard's contents summary or through the Demo theme is the offline-catalog lane (33.11–12); this story supplies the pack, its manifest and its records. Not done, and not claimed: **nobody has listened** to the cues yet — level and loop correctness are measured, not heard, so the audible check the acceptance asks for needs a human ear; PR #4553 can close once this branch's integration is reviewed, and its workbench copy of the same scripts is then redundant.

## Library title cue (2026-12-07)

The contract's eighth reusable cue is the owner's approved title music. The owner's recorded CC0 dedication covers it (title pack rights record, 2026-12-06), and the supplied MIDI is in the repository unchanged (`docs/design/basic-demo-title/Neon-Classic-Rebalanced.mid`, SHA-256 `e6a77e08…fdfe4`, 27,091 bytes). The `starter-audio` pack therefore carries a **byte-identical copy** as `Media/music/title-theme.mid`, version 1.1.0, with the owner dedication and the Flow Music source record beside it (read from the title pack's manifest so the rights wording has one source). It is not the #4553 substitute: that name `title.mid` stays out of the pack, the supplied MIDI is never edited, and the Demo keeps playing its title from the `basic-demo-title` pack. The generator refuses to build unless the supplied file still matches the recorded hash, and the tests compare the library's bytes to the owner's original.

The same change makes the wizard's pack-size assertions exact (#4861): they are computed from the pack manifest by code that does not use the production formatter.
