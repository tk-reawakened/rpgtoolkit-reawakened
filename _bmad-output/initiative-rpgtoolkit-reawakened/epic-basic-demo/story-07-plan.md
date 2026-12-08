---
type: feature
title: "Implement the extravagant editable title screen"
ticket: 7
status: in-progress
risk: high
---

# Implement the extravagant editable title screen

## Goal

Use the approved title and audio, retaining the upper rainbow exactly as created, with only minimal necessary adaptation elsewhere. Deliver usable game resources with real New Game, Continue, Settings and host-appropriate Quit actions and shared preferences.

## Acceptance

Compare the running upper rainbow with the approved animation in normal-motion mode; the lower controls remain live and are outside the exact-match comparison. Verify the chosen arrangement and mix through the shipped audio path, and check the static reduced-motion presentation separately. On shipped players all controls work immediately. Continue is disabled without candidate saves; corrupt-only and incompatible-only candidates are clearly refused on activation without deleting saves or trapping the title. No validity probe loads into live state. Volume, gesture-gated audio and readable shared reduced-motion composition work. Settings invokes 34.7's documented presentation-independent model/action surface over the shared owner; this handoff must exist before implementation, and `a11yPref` remains read-only.

The [production contract](../../../docs/design/basic-demo/starter-contract.md) is binding for this story's part of E1–E6. Do not reduce the manifest, substitute a fake screen, infer licence clearance, or bypass an unfinished provider to claim completion.

## Ownership and handoff

Own title resources/programs only; common project assembly and startup selection stay with the installer/integration lane.

## Prerequisites

The entry's exact `after` list is authoritative. Rebaseline providers before starting; an in-review prerequisite is not permission to merge its consumer ahead of the actual provider. The [inception proposal](discovery/inception-proposal.md) records provider evidence and conditional host checks.

## Verification approach

Use focused tests of the changed behaviour and callers, authored data from the contract, and paced real-host proofs for changed UI. Every new test stays under the one-second rule or records the required exception. For high-risk file/state changes, independent review and failure-path host proof are the additional gate. No test or host proof has run for this unimplemented story.

## Design authority

Jensen authorized autonomous recommendations, design decisions, publication and reviewed merges during inception. No creative approval checkpoint is pending; unavailable credentials, reuse rights or genuinely unsupported provider contracts remain explicit blockers, not permission for a fallback.

## Delivery (partial, 2026-12-05)

**Released with a deferred media payload.** The title is the pack [`basic-demo-title`](../../../content/basic-demo/title/pack.json) in `content/`, listed in the release catalog and in `content/payload-index.json`. Its supplied still, animation and MIDI are recorded as CC0 on the owner's 2026-12-06 confirmations (made with his own AI tooling; the MP4 with ChatGPT; the song on Flow Music Plus; applicable terms permit the dedication); the project relies on them and cites only the specific provider statements recorded. The 44 MB MP4 is not in the editor's startup bundle: every host build copies it to `dist/content/` after checking its size and SHA-256, and installation reads it on demand through the existing verified installer ([release manifest](../../../docs/design/basic-demo/release-manifest.md#large-payloads-and-deferred-delivery)). A host with the payload offers the Demo with the title and sets `startupPrg = title.prg`; a host without it offers the plain Demo. The [title contract](../../../docs/design/basic-demo/title-contract.md) holds the derivation, the controls and the remaining gaps.

Working now, proven: the wizard's ordinary path writes the pack from a disk catalog (hash-verified), the engine composes the still with the animation frame the state reports (zero differing pixels above the button band, rim advancing), the supplied MIDI plays looping at 7359 ticks, New Game reaches `home.brd`, Continue loads a valid save through the stock picker and `Load` and refuses a corrupt one without deleting saves or trapping the title (the title exits immediately on success so the restored board's enter drawing survives; a load marker replaces reliance on `load`'s unusable return), Quit posts exactly one host quit request and leaves the page usable, a pointer release activates New Game, the picker is drawn with the pinned layers hidden, and the ordinary export's bytes replay the title in isolation with the notice and the supplied MIDI and no MP4.

**Open, and why this is not complete:**
- **Exact upper rainbow.** Review rejected the threshold overlay: vacated wave pixels below the threshold let the still's arc ghost through. Exactness needs the full footprint opaquely, and full-duration exactness needs all 3695 source frames — 2.6 GB of decoded art (479 MB for the wave band alone), with every host caching each decoded texture. A bounded solution requires runner-level decode-on-demand/eviction and a hundreds-of-MB pack; current 15 fps cycles drift 6.19/255 after the first pass.
- **Scroller travel, star travel and note-reactive glints** are not carried, for the same per-frame cost; re-rendering them in engine text would substitute the owner's lettering.
- **Reduced motion** waits on `#1102`/`#1104` (no `a11yPref`, no preference state); the exact change is in the contract.
- **Settings** waits on 34.7 (`#1104`).
- **Startup integration** is delivered through the host: `startersWithTitle` replaces the Demo item when the host ships the payload, and the plain catalogue otherwise. The remaining work belongs to the rest of the title's own gaps above.
- **Rights** are recorded as CC0-1.0 in the pack, resting on the owner's 2026-12-06 confirmations; the record cites only the specific provider statements it lists.
