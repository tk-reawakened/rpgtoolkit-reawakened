---
type: feature
title: "Open and export the first portable demo scene"
ticket: 2
status: done
risk: high
---

# Open and export the first portable demo scene

## Goal

Deliver the complete Mum-and-Packed-Lunch opening through ordinary creation/export, with real starting fencing foil/jacket equipment, saved Destiny-message/main-objective records, the shared manifest/installer and proof harness.

## Acceptance

A creator plays the opening with real fencing foil and varsity jacket equipment, its received Destiny message and main objective, changes a line, saves/reopens and runs those exact exported bytes in isolation. Gear and quest/message records survive restore for the phone while Blank remains unchanged.

The [production contract](../../../docs/design/basic-demo/starter-contract.md) is binding for this story's part of E1–E6. Do not reduce the manifest, substitute a fake screen, infer licence clearance, or bypass an unfinished provider to claim completion.

## Ownership and handoff

Own the shared release manifest schema, content-copy abstraction and minimal opening fixture/proof harness. Record the manifest boundary in a normative docs-first commit before implementation. Supply ordinary equipment definitions and inventory entries for the hero's fencing foil and varsity jacket, plus documented persisted message/objective keys and one real Destiny message/main objective. The phone can then exercise equip/save/load and quest restore before 33.9 extends the content. Use the existing inventory/equipment/save providers; later integrations extend this owner rather than create another installer or state store.

## Prerequisites

The entry's exact `after` list is authoritative. Rebaseline providers before starting; an in-review prerequisite is not permission to merge its consumer ahead of the actual provider. The [inception proposal](discovery/inception-proposal.md) records provider evidence and conditional host checks.

## Verification approach

Use focused tests of the changed behaviour and callers, authored data from the contract, and paced real-host proofs for changed UI. Every new test stays under the one-second rule or records the required exception. For high-risk file/state changes, independent review and failure-path host proof are the additional gate.

## Design authority

Jensen authorized autonomous recommendations, design decisions, publication and reviewed merges during inception. No creative approval checkpoint is pending; unavailable credentials, reuse rights or genuinely unsupported provider contracts remain explicit blockers, not permission for a fallback.

## Portable opening accepted at `97b1a942d`

[PR #5509](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/5509) resolved the remaining [opening sequence](../../../docs/design/basic-demo/opening-contract.md#the-opening-sequence) gap. The [640×480 player capture](../../../media/basic-demo/workbench/people-creatures/proof/candidate-mum-yoga/home.png) shows Mum balancing on the mat. The installed-project test in `packages/editor-model/test/content-pack.test.ts` checks both animation sets, including diagonal turns, resolves the frame and verifies the 24 supplied clips and frames against their original hashes.

The [browser-editor walkthrough](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4380#issuecomment-8111906398) confirmed that changing Mum's dialogue survives reopening the project. The [owner's CC0 clarification](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4589#issuecomment-8221429008) and #5502 resolve the remaining notice question. This does not infer the missing generation details or approve the visual direction (#4562).

| Opening contract | Evidence in `tools/editor-vscode-test/test/starter-opening.test.ts` |
| --- | --- |
| Saved edit, gear, Destiny messages and objective | Lines 134–181 reopen the project and check the edited dialogue, equipped slots and exact records. |
| Portable game | Lines 184–224 load the export's own manifest and play the edited archive with its notice, without the source project. |
| Restore and no duplicate lunch | Lines 227–323 load a named phone save over different live state and check equipment, messages, objective and repeat conversation. |
| Blank | The final test requires only the main file, with no Demo startup, board or character. |

The bundled opening also played from the title in the browser player (see the [town walkthrough](story-09-plan.md#browser-player-walkthrough)). The following implementation notes describe the earlier draft, not the current release status.

## Implementation record

- Worktree `/private/tmp/tkr-4380-starter-opening`, branch `feat/4380-starter-opening`, based on origin/main `14fd5f8cc`.
- Docs first (commit `0570390e`): `docs/design/basic-demo/release-manifest.md`, `opening-contract.md`, the link from `starter-contract.md`, and the pack-backed row and rule in `docs/spec/formats/packaging-and-paths.md`.
- Content: `content/basic-demo/opening/` (`pack.json` and 42 files: home board, interior tileset, Rowan, foil/jacket/lunch/Mum items, two programs, Hero/Mum clips and frames, notice) authored by `tools/content/basic-demo-opening/author.mjs` and embedded by `tools/content/generate.mjs`.
- Installer: `packages/editor-model/src/content-pack.ts` (strict manifest, dependency closure, collision refusal, hash verification, contribution, plain-language summary), `bundled-content.ts` and its generated module, the `basic-demo` wizard item with mutual exclusion (`new-project.ts`, `new-project-view.tsx`).
- Proof harness: `packages/runner-harness/src/game-session.ts` (real interactive engine profile; keys, saves, drawn text, screen, menu screens).
- Tests run 2026-12-05: `content-pack.test.ts` 8/8; `starter-opening.test.ts` 3/3 (the wizard's Demo plays with foil and jacket equipped; an edited line survives save, reopen and the exact exported archive played with no source project; gear, Packed Lunch and objective survive the stock Save to Load flow in a second session; Blank writes only its main file); `new-project.test.ts`, `new-project-view.test.ts`, `new-project-hosts.test.ts`, `new-project-vscode-command.test.ts` 57/57.
- Defect found and filed: #4546 — `equip`/`remove` silently did nothing for a bare character filename. It was fixed on main by [PR #4776](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4776), and main's canonical ticket is `backlog/bug-equip-bare-character-filename.md` (this story keeps no ticket of its own for it). Discovery record: `equip("rowan.tem", 3, "fencing-foil.itm")` in a board enter program completed with no diagnostic and changed nothing, while `"Rowan"` (the character's name), `"chrs/rowan.tem"` and `"Chrs/rowan.tem"` equipped correctly. The spec (`docs/spec/engine/rpgcode-functions.md`, Items, inventory, shop & gold) says `handle` accepts a player handle or character filename; `partyActor()` in `packages/core/src/script/packs/inventory.ts` compared the argument with the whole lower-cased `source` (stored with its folder, `chrs/rowan.tem`), so a bare filename matched no member and the call returned `{ value: null }`. Reproduced on a project made from the wizard's Empty first character: inventory after the call stayed `{"items":[{"source":"item/fencing-foil.itm","quantity":1}],"equipment":[]}`, whereas with `"Rowan"` it was `{"quantity":0}` with `equipment:[{"slot":"right-hand"}]`. Workaround kept in the opening: the program uses the character handle `Rowan`.
- Not done / open: a paced real-browser walkthrough of the wizard and a screenshot of the played opening were not run, so the installed-host visual proof is not claimed; the archived Hero/Mum art's generation details are unrecorded in `media/basic-demo`, so its provenance is reported, not marked verified. Draft PR left for review; not merged.

- Owner correction (2026-12-05): the procedural interior does not match the Hero/Mum/Brookvale reference. The pack records it as a placeholder study (not release art), the PR stays draft, and no polished-visual acceptance is claimed. Supplied reference sheets stay unused for release because their generation details are unrecorded (media/basic-demo README); replacing this art belongs to the interior-art story and must be reviewed there.

- Supplied-reference identity (owner correction 2026-12-05): supplied Hero/Mum art is used unchanged and is not replaced; undocumented race/ancestry/class and appearance are treated as unknown and asserted nowhere; supplied opening dialogue is kept verbatim, and the only added lines (Mum's lunch wording, the objective sentence, optional banter) are flagged as production copy pending review, not established character fact. Visual acceptance stays unclaimed.

- Title/audio owner ruling (2026-12-05): the approved title screen and music are supplied owner decisions, not references. This story contains, generates and substitutes no title/audio; the title story must use the supplied assets through the documented runtime with the upper rainbow exactly as supplied and only minimal derivation. Their release rights are their own recorded terms, distinct from the library CC0 dedication; no clearance or unsuitability is asserted.
