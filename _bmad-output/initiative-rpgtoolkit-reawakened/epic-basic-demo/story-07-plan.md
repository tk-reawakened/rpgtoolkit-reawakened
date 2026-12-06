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

## Delivery

**Implemented on `feat/basic-demo-faithful-title` (2026-12-05), pending the parent's integration into draft PR #4750.** The title is the content pack [`basic-demo-title`](../../../content/basic-demo/title/pack.json): the owner's still scaled once into the 640×480 view, one 15 fps loop each of the rainbow rim and rainbow wave cut from the supplied video, the supplied MIDI copied byte for byte, and `Prg/title.prg` with a stationary engine-owned surface over the still's own four buttons. The [title contract](../../../docs/design/basic-demo/title-contract.md) records the derivation, the launch wiring, the controls, the reduced-motion blocker and the rights record.

Proven: `node tools/content/basic-demo-title/verify-rainbow.mjs` compares the composed rainbow with the supplied animation at source frames — rim mean 0.22 of 255 (worst 7), wave mean 0.48 (worst 7); `tools/editor-vscode-test/test/starter-title.test.ts` boots the real engine over the wizard's verified pack, asserts the composed 640×480 art is exactly the still plus that frame (zero differing pixels above the button band), the MIDI's 7359 ticks looping, the four rectangles on the drawn buttons, New Game into `home.brd`, a valid Continue load, a corrupt Continue refusal that deletes nothing and leaves the title usable, Quit leaving the title usable, and the ordinary export's isolated replay with the notice and the supplied MIDI and no MP4; `tools/content/test/title-pack.test.mjs` holds the provenance records.

Not done, and not claimed: **reduced motion** (the engine has no `a11yPref` and no preference state — `#1102`/`#1104`; the exact four-line change is in the contract), **Settings** (waits for 34.7's shared surface, `#1104`), the scroller/star/glint motion (not carried; reasons in the contract), and **rights** for any distribution of the owner's still, animation or MIDI (recorded `NOASSERTION`; no clearance is asserted). The Demo pack does not yet name `title.prg` as its start-up program: the integration lane applies that one field when it assembles the Demo, per the contract.
