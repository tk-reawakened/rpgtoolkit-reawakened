---
type: feature
title: "Implement the extravagant editable title screen"
ticket: 7
status: done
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

Use focused tests of the changed behaviour and callers, authored data from the contract, and paced real-host proofs for changed UI. Every new test stays under the one-second rule or records the required exception. For high-risk file/state changes, independent review and failure-path host proof are the additional gate. The proofs that ran are listed under Delivery.

## Design authority

Jensen authorized autonomous recommendations, design decisions, publication and reviewed merges during inception. No creative approval checkpoint is pending; unavailable credentials, reuse rights or genuinely unsupported provider contracts remain explicit blockers, not permission for a fallback.

## Delivery (2026-12-25)

The title is the released pack [`basic-demo-title`](../../../content/basic-demo/title/pack.json). The [title contract](../../../docs/design/basic-demo/title-contract.md) is the description of what it does. The gaps recorded here on 2026-12-05 are closed: the owner's movie now plays natively (rainbow, scroller, stars and glints), reduced motion keeps the poster, and Settings uses the shared model. The shipped movie is the 14 MB re-encode the owner approved on 2026-12-14.

| Acceptance point | Proof |
| --- | --- |
| Upper rainbow matches the approved animation; lower controls live and outside the comparison | `tools/browser/tests/basic-demo-title.spec.ts`: frame at 0:46 against the shipped movie, and that movie against the owner's |
| Mix through the shipped audio path, gesture-gated; volume | same spec: analyser on the player's audio graph, gain after Quieter, silence before a gesture |
| Static reduced-motion presentation, shared preference and system preference | same spec |
| New Game, Continue, Settings, Quit work immediately (web player only, see below) | same spec, and `tools/editor-vscode-test/test/starter-title.test.ts` |
| Continue disabled without candidates; corrupt and incompatible saves refused, kept, title usable; no probe load | `starter-title.test.ts` (corrupt, newer save version); browser refusal proof in the spec |
| Settings uses 34.7's model; `a11yPref` read-only | `starter-title.test.ts`: the panel changes the shared preferences and they carry into the game. By inspection, `title.prg` never mentions `a11yPref` |
| Editable resources; export carries them | `starter-title.test.ts`: the exported archive plays the title from its own bytes |

**Not verified:** the title has been driven in a real browser player (Chromium) only, not in the desktop, Android or iOS players; the walkthroughs of the shipped distributions in 33.16 (#4394) carry that check. No player speaks screen-reader output yet; that bridge belongs to 34.7 (#1104). Whether the mix sounds right is the owner's judgement, not a test's.
