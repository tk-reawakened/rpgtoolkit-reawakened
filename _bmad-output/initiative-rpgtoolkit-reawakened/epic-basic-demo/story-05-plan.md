---
type: feature
title: "Finish reusable props icons and effects"
ticket: 5
status: in-progress
risk: medium
---

# Finish reusable props icons and effects

## Goal

Complete the contract’s vehicle, world-prop, item/action-icon and effect inventory while retaining useful archived variants and separating the Demo theme selection.

## Acceptance

A non-demo inventory and scene use the released props and icons at game size, and all advertised effects read correctly on light and dark backgrounds with valid bounds and provenance.

The [production contract](../../../docs/design/basic-demo/starter-contract.md) is binding for this story's part of E1–E6. Do not reduce the manifest, substitute a fake screen, infer licence clearance, or bypass an unfinished provider to claim completion.

## Ownership and handoff

Own prop/icon/effect sources and its per-family manifest; keep cast/scenery files with their owners.

## Prerequisites

The entry's exact `after` list is authoritative. Rebaseline providers before starting; an in-review prerequisite is not permission to merge its consumer ahead of the actual provider. The [inception proposal](discovery/inception-proposal.md) records provider evidence and conditional host checks.

## Verification approach

Use focused tests of the changed behaviour and callers, authored data from the contract, and paced real-host proofs for changed UI. Every new test stays under the one-second rule or records the required exception. For high-risk file/state changes, independent review and failure-path host proof are the additional gate. The family's own checks and reuse proof have run; the record below lists the exact commands and results, and review/merge remain with the parent.

## Design authority

Jensen authorized autonomous recommendations, design decisions, publication and reviewed merges during inception. No creative approval checkpoint is pending; unavailable credentials, reuse rights or genuinely unsupported provider contracts remain explicit blockers, not permission for a fallback.

## Owner corrections and current direction (2026-12-05)

- The supplied artwork is the creative decision and the source of truth. Preserve it exactly; do not
  redesign, substitute, invent unknown attributes, or replace Hero/Mum, scenery, props, vehicles,
  title or audio. The title's upper rainbow stays exactly as supplied.
- The flat procedural set was rejected as not matching the supplied art. Its generated packs were
  removed from the candidate release tree on 2026-12-05; the sources, previews and checks remain in
  `media/basic-demo/workbench/props-icons-effects` as labelled draft history (the pushed branch
  keeps them). Defects found by independent review are filed separately and not closed by removal.
- Supplied art is now published as `content/library/archived-vehicles`,
  `archived-street-props` and `archived-lighting`, preserved as supplied, with honest provenance:
  owner-supplied sheets; upstream generator, model and terms are **not recorded** and remain
  unverified (the earlier session/model attribution was corrected); project dedication only to the
  extent the project holds rights. No clearance is claimed. The exact unestablished legal fact is
  whether the project can dedicate these supplied sheets/outputs under CC0 without upstream terms.
- New art is allowed only for genuinely missing assets, reference-conditioned on the supplied
  designs, with the same recorded provenance. First representative sample: a market stall beside
  the supplied street props at 1x and 2x in
  `media/basic-demo/workbench/props-icons-effects/candidates/missing-props/` (session
  `01a24694-2ef0-7c20-b1ff-b7401bd924ec`, gpt-6.1-terra). It is a draft candidate, not release art,
  and independent review has not accepted it.

## Consumer and manifest work (current tree)

- `check_packs.py` + `check_tkrpack.mjs` validate only the three family manifests, their hashes,
  provenance links, paths and atlas crops (native-data): OK (48/30/22 assets). This addresses the
  scoping half of #4582; the shared 33.2 validator replaces the local schema copy when it lands.
- `check_scene.mjs` builds a scene from the three archived `.tkrpack` files through `buildScene`
  and renders it in the headless engine: six placements, 14,978/14,978 sprite pixels match the
  supplied atlases, zero diagnostics; capture at `previews/archived-scene-1x.png`. This proves the
  supplied art is consumable through the release path.
- The supplied packs carry anchors but no collision or walk-behind authoring (the archived README
  says this); props/vehicles still need footprints before the family's "authored collision" bar is
  met.
- Candidate stall: PropsVisualReview failed the first cut on enclosed matte and anchor; both fixed
  and re-submitted (3,716/3,716 pixels exact on light paving and dark road, 3x3 kept). No batch
  until the re-review passes.

## Provenance corrections (2026-12-05)

Independent provenance review found the archived notices wrongly attributed the supplied sheets to
Codex session `01a23e8c…`. That session records the sheets as owner-supplied attachments, not
generation calls; quoted model names came from tool documentation. The three archived packs and the
family manifest now record: owner-supplied; upstream generator/model/terms unverified; project
dedication only to the extent rights are held; no clearance claim. Versions bumped to 1.0.1.
The candidate's `provenance.json` now records the executed call (session `01a24694…`, tool
`image_gen.imagegen`, agent `gpt-6.1-terra`, image backend `gpt-image` with unknown version,
`num_last_images_to_include: 3`, the rewritten prompt), attachment SHA-256 digests and the raw
output filename/hash. Findings filed as #4618 and #4619; the candidate visual findings are #4620
(outline stripped), #4621 (comparison baseline) and #4622 (no actor/depth/footprint proof).
#4620 and #4621 are fixed; #4622 now has renderer-level depth assertions (front: 612 covered over 612 overlap; behind:
0 covered over 82 opaque overlap with 338 visible beside/above the opaque awning (mask uses the
full 64 px frame height)) and a
movement-phase collision proof (blocked at x=264 with the solid, advances to x=268 without it).
Re-review pending.

## Supplied-asset audit (2026-12-05)

`audit_supplied.mjs` wrote `content/library/archived-assets.audit.json` for all 100 supplied
frames. Follow-up classification after the owner's warning not to rewrite supplied anchors blindly:

- **Anchors (was #4642):** every frame's anchor differs from the last opaque row by exactly 1 px
  (2 px for four vehicle frames). That is deliberate outline padding inside the cell, not a
  consumer-visible float; the item is closed as not a defect and no anchor was moved.
- **Collision (was #4641):** solid footprints were authored from each frame's bottom silhouette for
  ground-standing assets (vehicles 48, street props 30, lighting 15; wall-mounted/string assets
  intentionally none), with art and anchors unchanged; a movement-phase check blocks at a supplied
  bench and the engine scene still matches 14,978/14,978. Walk-behind was restored in 1.0.5 after
  checking E-30: an under vector promotes only its own layer unless flag 2 is set, so a prop and its
  under vector placed on an objects layer above the ground tiles occlude the actor without repainting
  the ground. The two-floor proof passes on a patterned backdrop (behind overlap 614, covered 0,
  visible 237, background unchanged; front covered 399). Placing the vector on the ground layer would
  repaint that layer, which is board authoring rather than a renderer defect; #4651 was closed with
  that evidence. #4641 stays open for tall lamps and fore/aft.
- 22 lighting frames carry partial alpha (baked glow, recorded as a property); no duplicates or
  edge-touching art. Heuristic grouping gives 42 world-prop design groups, still `needs-audit`.
  Vehicles remain the known five supplied designs. Packs are at 1.0.5 with a `collision-authoring` source entry.

## Geometry review evidence and proof gates

`geometry_check.mjs` writes `content/library/geometry-review.json`: a representative movement-phase
step is blocked by a supplied bench, vending machine, ground lamp and vehicle; the wall-mounted
sconce intentionally has no solid and is passed through. Under/walk-behind vectors remain 0 and are
recorded as an explicit limitation for independent geometry review; #4641 stays open until that
review, not merely a vector count. `verify_family_proofs.mjs` refuses to pass with empty proof
inputs (currently exit 2 BLOCKED) and, when icons/effects are declared, decodes every clip and
compares frame references/count/delay plus icon files and item sources.

## Missing-family inventory and proof infrastructure

`content/library/archived-art.family.json` now has a structured inventory; `report_inventory.py`
checks it against the real packs and reports gaps (vehicles met; world-prop distinct count needs
audit; icons, effects and theme missing; `--strict` fails while gaps remain).
`discovery/props-family-proof-design.md` designs the stock-inventory and all-effects proofs over
real item/clip data on light and dark scenes. Those proofs remain blocked, not green, until the
missing families exist; no supplied art is replaced.

## Independent review findings (filed, not closed)

#4582 family checker scans unrelated packs; #4585 stale generated catalog/bundle; #4587 synthetic
icon grid instead of a real inventory; #4590 effects proof and clip verification; #4593 theme not
installable as its advertised subset; #4595 east/west moped and bicycle; #4596 display-case
walk-behind hides an actor in front; #4597 provenance omits archived inputs and AI-authored code;
#4598 poison bubbles never pop. #4559 (pack folder) and #4562 (owner style) remain separate and are
not duplicated. Items 1, 2 and 5 are restructured by the removal of the procedural packs, but stay
open until the replacement release tree is reworked and rechecked; 6, 7 and 9 concern assets that
are withdrawn and must be fixed before any replacement reuses that code; 8 is addressed for the
supplied packs by their new provenance records and remains open for the missing families.

## Verification record (procedural draft, historical)

The following results describe the withdrawn procedural set; they are not acceptance of the current
candidate and are kept only as draft history.

## Implementation record (2026-12-05)

**Delivered.** Five packs under `content/`: `props-world` (51 distinct props / 55 placeable states with anchors, footprints and walk-behind), `vehicles` (five original designs in four views plus seven colour variants), `item-icons` (33 distinct 32×32 icons), `combat-effects` (ten effects as frames plus `RPGTLKIT ANIM` clips) and the `demo-theme-props` theme selection. `content/library/props-icons-effects.family.json` enumerates every asset with purpose, rect, anchor, tags, variant relation and clip path; no aggregate catalog or game program is touched.

**Sources and rights.** All artwork is drawn by `media/basic-demo/workbench/props-icons-effects/*.py` from shape primitives (no image, model or third-party input) and dedicated CC0-1.0; `pack.json` and `Notices/` carry method, tool terms, inputs, modifications and licence. The archived vehicle/street/lighting sheets from PR #4126 have no recorded generating tool or terms, so they are not released; they stay in `media/basic-demo` and are listed as `archivedPreserved`. The five required vehicle designs and variant colours were redrawn so the release does not depend on unclear rights.

**Checks run.**
- `python3 media/basic-demo/workbench/props-icons-effects/check.py` — OK: 118 files, every size/SHA-256, source and licence present, atlases in bounds with no overlaps, every baseline row on its anchor, binary alpha, icons distinct (closest silhouette IoU 0.89), effects readable on light and dark (outline ≥ 3:1, weakest dark body share 61 %), theme copies no library art, archived files present.
- `node media/basic-demo/workbench/props-icons-effects/proof.mjs` — OK: a non-demo market street built from the packs through `buildScene`, rendered by the headless engine; 34,086 prop pixels and 15,649 icon pixels match the released PNGs exactly at 1×, 20 placements, 30 generated vectors, zero diagnostics, heal effect present. Captures in `previews/reuse-proof-scene.png` and `previews/reuse-proof-ui.png`.
- `readAssetPack`/`checkAssetPack` and `checkProjectArtAssets` report no problems for both tkrpacks.

**Decisions.** Packs use the 33.2 `pack.json`/`files/` boundary; the `.tkrpack` files sit at `Bitmap/library/packs/` because the manifest permits only reserved folders and the scene contract does not fix the pack folder. The theme is a curated `.tkrpack` plus icon/effect selection, holds no copied library images and depends on the four library packs.

**Gates (not yet passed; acceptance is not claimed).**
- **Merge order.** The `pack.json` schema is the release-manifest boundary owned by 33.2 (#4380). That contract is written but still unmerged on `feat/4380-starter-opening`, so these packs must not merge ahead of it; if the boundary changes during review, regenerate and revalidate the five `pack.json` files.
- **Independent review and visual acceptance.** The family was produced by the implementation agent. Scope, rights and the visual quality of every family still need an independent reviewer, and the reviewer should run `check.py` and `proof.mjs` themselves.
- PR #4560 is a draft until both gates pass. Story 33.11 later owns the aggregate catalog, dependency-closure copy and the final theme pack; it reads these manifests rather than editing them.

## Replacement delivery (2026-12-05, current)

**Worktree and revision.** `/private/tmp/tkr-4383-props` on `feat/4383-starter-props`, commit
`e0a1fa9ae` (parent `4ed96a74e`), draft PR #4560. This supersedes the procedural delivery record
above; that record stays as history.

**Delivered release packs.**
- `content/library/item-icons` — 25 reference-conditioned 32×32 icons (items, three herbs, lunch,
  potion, pendant, mascot, chest, equipment and action glyphs).
- `content/library/combat-effects` — eight reference-conditioned 48×48 effects as six frames plus
  `.anm` clips at 0.08 s: poison-recovery, rune-seal, sunburst-heal, stun-stars, focus-sparks,
  bubble-burst, blossom-bloom, arcane-ward.
- `content/library/world-props-additions` — 12 reference-conditioned props (market stall, well, cart,
  noticeboard, planter, cafe table, bicycle rack, fruit crate, barrel, garden arch, tool shed,
  laundry line) with anchors, footprints and walk-behind; the tkrpack parses to 12 assets.
- `content/theme/demo-theme-props` — name-only selection over the five released packs; no art copied.
- `content/library/archived-art.family.json` — inventory now reports vehicles met (5), world props
  met (43 = 31 audited supplied designs + 12 additions), icons met (25), effects met (8), theme met
  (selection). `report_inventory.py` prints “inventory metadata consistent”.

**Sources and rights.** Each new pack records the executed OpenAI image-tool call (session, date,
agent model, image backend and unknown exact version), the prompt file, attachment and raw-output
SHA-256 digests, and all matte/downscale/quantise steps. The packs cite the OpenAI Terms of Use and
carry only a project dedication to the extent rights are held; no clearance is claimed. Supplied
art is unchanged and still carries its own unverified-upstream provenance.

**Verification actually run on the final edit.**
- `check_packs.py` → OK: six library packs + theme, all sizes/hashes/notices; `check_tkrpack.mjs`
  parses 48 + 30 + 22 + 12 assets.
- `check_scene.mjs` → eight placements (six supplied, two additions), 19,972/19,972 engine pixels
  exactly match released atlases, 15 vectors, 0 diagnostics.
- `verify_family_proofs.mjs` → 25 icons and 8 effects; every clip decodes with six frames, 0.08 s
  delay and matching frame references. The verifier now constructs `BinaryReader` correctly and
  normalises clip paths.
- `candidates/icons-1/inventory_check.mjs` → 24/24 icon/panel matches before the action; the potion
  stack is used (`takeitem` + full heal) and its icon disappears on both light and dark panels while
  every other stack remains; panel backgrounds are asserted.
- `candidates/effects-1/effects_check.mjs` → all 16 effect/background cases animate; weakest changed
  area 359 pixels, weakest contrast 159.5; all frame borders transparent.

**Blockers / handoff.** Independent review and merge are the parent's. Final theme presentation and
the aggregate catalog remain 33.11's integration; this story ships the selection only. The supplied
31-design count is a recorded manual audit, not an automated grouping. PR #4560 is the draft.

## Independent review remediation (2026-12-05)

PropsPackReview and PropCandidateVisual rejected `9b015166a`. Fixes on the current branch:

- **#4593 theme compatibility.** `demo-theme-props` now writes versioned dependency objects in
  `pack.json`; `check_packs.py` rejects bare dependency IDs. The provider shape is enforced by the
  checker, though the full installer is still 33.2's.
- **#4587 potion proof.** `inventory_check.mjs` now runs the real stock `itemmenu()`, sends the Use
  keys, asserts the potion stack disappears while every other stack remains, and asserts the live HP
  bar grows (101 → 201 painted pixels) from `gethp("Hero")`. It covers twelve representative icons,
  not all 25.
- **#4596 under geometry.** The new additions use foot-triggered under vectors (`attributes: 0`);
  geometry_occlusion checks stall, well and cart behind and in front, and the actor-only control now
  composes `targetBoard` and asserts control differences.
- **#4590 effects.** Adoption uses one shared crop/scale/origin per clip so growth and fade survive;
  a frame with fewer than 8 visible pixels is replaced by a scaled neighbouring frame. The proof
  checks every source frame on both backgrounds for visible area and average contrast, then every
  sampled engine frame, and labels attack/heal/support action feedback. This is representative
  action feedback, not a full encounter.
- **Visual P2s.** Guard's neighbour boot strip was cropped out; poison/focus navy matte remnants are
  removed by a background-distance pass; the garden arch has two post solids with a 28 px opening.
- **Provenance P1.** Each effect now has its own executed-session source, model and raw-output hash;
  the chest has its own `generated-chest` source. Effect sessions and models are read back from the
  recorded rollout files; unverified fields say `unknown (not recorded)`.
- **Perturbation proof.** Removing `itemmenu()` fails the inventory proof; blanking a released effect
  frame fails readability; reverting `targetBoard` to `board` fails the actor-only control; making
  theme dependencies bare IDs fails `check_packs.py`.

**Still open / not claimed green:** #4585 catalog/bundle regeneration needs the 33.2 generator, which
is not on this base; #4641 tall-lamp walk-behind and fore/aft vehicle collision are still missing;
release rights for the supplied upstream art remain unresolved, so the PR stays draft and no
unrestricted CC0 redistribution is claimed. The proof covers 12/25 icons and 2/12 additions in engine
scenes; no broader coverage is asserted.

## #4641 geometry and re-review fixes (2026-12-05)

- Tall ground lamps now carry foot-triggered walk-behind (`attributes: 0`) in
  `archived-lighting`; the rune lamp is checked behind and in front with the actor-only control.
- `geometry_check.mjs` exercises fore/aft vehicle blocking: a hatchback blocks movement from south
  (northward) and from north (southward), not only the original east approach.
- The garden arch's solids leave a 34 px opening (stock actor base is 30 px); a real movement-phase
  step walks north through it (y 360 → 40) and the check requires the traversal.
- Effects adopt a shared per-clip crop/scale, remove border-connected navy backing, and compare
  against the **same scene with clips disabled** rather than a flat fill; portraits were removed from
  sampled cells. Per-frame source checks remain.
- The theme selection is now a curated subset (8 vehicle frames, 26 props, 12 icons, 8 effects), not
  the full six-pack inventories.
- **Still open:** #4585 waits for the 33.2 catalog/bundle generator; action-triggered
  attack/heal/support feedback is not implemented (the proof is explicitly a gallery); supplied-art
  upstream rights remain unresolved; scene coverage is 2/12 additions and geometry coverage is 3.

## Gate tightening after third review (2026-12-05)

- `geometry_check.mjs` now requires the blocked event to carry a solid vector and no board edge, and
  the actor to stop within 40 px of the footprint. The arch case must clear the far edge
  (`y < 260`); the recorded run ends at `y=40`.
- Effects preserve the generated sparse tails again. The previous peak-copy replacement was removed;
  source checks assert one peak, no post-peak rebound, sparse first/last frames, and per-frame average
  contrast. Engine sampling allows tail frames with ≤4 changed pixels but requires at least two
  meaningful frames, each ≥8 changed pixels and ≥20 contrast.
- **Theme installer acceptance stays open.** The curated JSON is smaller, but the opening 33.2
  installer unions every file from each dependency, so it does not yet install the subset. This is
  blocked with #4585/33.2, not claimed green.
- Actual action-triggered attack/heal/support feedback remains open. Supplied-art upstream rights
  remain unresolved. PR #4560 remains draft.

## Action hook and final gate (2026-12-05)

- Added a focused `battle-actions.test.ts` case: real stock battle `special` actions (attack rune seal,
  support arcane ward) and a real stock battle item heal start their released `.anm` clips through the
  stock animation hook **after** the action resolves; the heal assertion checks HP 10→15. This is
  action-level instrumentation, paired with the existing light/dark renderer playback proof. It is not
  a battle-screen pixel capture.
- The garden-arch gate now also asserts the actor stays within x 283–317 while crossing the posts, so
  a later detour cannot satisfy the far-edge check.
- Theme subset installation and #4585 remain gated on 33.2 and are not claimed. Supplied-art upstream
  rights remain unresolved; PR #4560 stays draft. Scene coverage is still 2/12 additions and geometry
  3 additions.

## Action feedback blocker (2026-12-05)

The stock-action dispatch test now asserts exact callback sequences once, after the action resolves:
attack (rune-seal), an ally support action on the attacker's battle side (arcane-ward, ally SMP
10→15, HP 20), and item heal (sunburst-heal, HP 10→15). All three compare the exact callback
sequence; focused test duration is 101 ms.

This is **not** claimed as visible battle feedback. The production `stock_battle` default
`animate` returns without drawing (`stock/stock_battle/startup.prg:482–485`), no shipped battle UI
binds a renderer for the released clips, and the test overrides the hook with a string recorder. A
visible proof needs a production binding of the supported hook in the battle screen plus a captured
battle frame; that is not present in this revision and is left as a concrete blocker rather than
simulated with labels or the gallery. The garden-arch gate now requires the actor centre at x
298–302 with at least one crossing sample, so the full 30 px base fits the 34 px opening.

## Docs-first battle effect renderer gap (#4664)

`docs/spec/engine/battle.md:303` explicitly lists “attack and effect animations” as **not in** entry
7.11. The stock package's `animate` default is also a no-op
(`stock/stock_battle/startup.prg:482–485`), and the only binding is the test recorder; no production
UI loads the named clips. The focused dispatch test therefore remains dispatch-only and is not
presented as visible feedback.

Filed #4664 for the owner/spec decision and implementation: effect position/layer/lifetime/cancel
contract, then a stock UI binding and a captured non-demo battle frame for attack/heal/support.
Implementing that binding now would exceed the approved BAT-11 boundary (G7), so it is left gated
rather than guessed. Supplied art remains unchanged.

Normative check for an authored extension: `docs/spec/engine/plugins-and-battle.md:16` records that
legacy plugins could replace the battle UI, but the Reawakened rule (`:269`) makes the treated battle
UI a package script, and no spec section defines `stockBattle.animate` or an authored battle-screen
presentation hook. `docs/spec/engine/battle.md:303` excludes effect animations from BAT-11. There is
therefore no documented supported extension to bind; inventing one would be a docs-first new-product
decision, not a TK3 claim. #4664 carries the exact gap and implementation outline.

#4664 screen-proof acceptance additionally requires legal target selection through the actual stock
Special/Items menus and capture after resolution. The current dispatch fixture passes targets directly
(Ward fp:0 ally; heal opposing-side target), so it is not offered as a player-selectable screen proof.

## Optional effect presentation implemented (2026-12-05)

Docs-first commits: `ca163004cc` adds `docs/spec/engine/battle.md#optional-action-effect-presentation`
and `1fd9f0997b` corrects the anchor to the target slot's top-left (no documented size query).

Production binding: `stock/stock_battle/startup.prg` records a request from `stockBattle.animate`,
starts one one-shot `pinnedanimation` at the resolved target slot in the next refresh, replaces an
active effect with `endanimation`, and ends it on battle finish. It does nothing when `file` is empty
or no battle UI exists. No core wait/thread/effect was added.

Visible proof: `packages/core/test/battle-action-effects.test.ts` boots the real stock battle UI and
uses the legal Special and Items menus: fire→enemy, Potion→Hero, Ether→Hero. Each composed frame has
exactly one pinned released clip over the target slot and >100 changed pixels in its 64×64 slot.
Screenshots are in `media/basic-demo/workbench/props-icons-effects/previews/battle-action-effects/`.
Durations: 1.15 s attack, 0.94 s heal, 0.94 s support; the attack is a recorded one-second-rule
exception for full battle boot. #4664 is implemented and remains open for independent review/merge.

Theme installer/#4585 and supplied-art upstream rights remain open. PR #4560 stays draft.

Fast-test rule: attack screen proof remains above 1 s after reducing every menu tick to the minimum
that still resolves the action and render. Logged exception in `battle-action-effects.test.ts`:
`guardrail-exception: fast-test #4667`, bound 1.5 s, reason that any cheaper recorder/unit proof would
miss the legal-menu→target→action→refresh→pinned-render path. Enhancement #4667 tracks a shared/faster
battle rig. Heal/support screen cases are under 1 s individually.

Review fixes after a750f17444: `actionEffect(file, fighter)` is a separate action-only hook; the
legacy `animate` stance/action callback is unchanged. `requestEffect` resolves the supplied fighter
through the live roster and rejects an unknown slot; it rejects while the presentation is inactive
and `begin` clears pending/id state. Docs state the true order: after HP/SMP/consume, before the
action program, pre-status for specials.

Screen tests now assert the pinned animation's exact slot x/y and compare against the **same resolved
action with the effect hidden/re-rendered**, not a pre-action frame. Screenshot writes are opt-in
(`BATTLE_ACTION_EFFECTS_RECORD=1`). Measured individually after the final code edit: attack 1.05 s,
heal 1.06 s, support 1.10 s; all three carry the fast-test exception #4667 (bound 1.5 s each).

Latest review pass: requestEffect resolves the passed fighter against the live roster and rejects an
unknown slot; `on == 0` rejects while inactive and `begin` clears pending/id; the docs now state the
real pre-status order. Screen tests assert exact x/y and compare the same action with the effect hidden;
screenshot writes are opt-in. Individual durations after final edits: 1.05/1.04/1.11 s, all under the
logged #4667 1.5 s fast-test exception. Remaining test debt: enemy-AI target and prior-target
displacement, battle-boundary stale request, and replacement/cleanup cases still need focused tests;
the implementation covers the corresponding guards but those cases are not claimed as proven.

Remaining action-effect proofs are now covered: a real enemy special after a prior enemy target
cursor resolves to the supplied player slot (0.63 s), an inactive presentation rejects the hook
(0.52 s), finish/begin clears pending state (0.58 s), stance-only pins the caster stance once and no
action overlay (0.77 s), and replacement/finish holds the first one-shot before replacing it.
Latest action-effect fixes/tests: `actionEffect` resolves the supplied fighter slot; inactive `on=0`
requests are rejected and `begin` clears pending/id; legacy `animate` is untouched; docs state the
true pre-status order. Tests now cover exact coords, same-action hidden comparison, stance-only
(no overlay), replacement (new id, one effect) and finish cleanup; screenshots are opt-in. Individual
durations: attack 1.12 s, heal 1.08 s, support 1.14 s, stance-only 0.97 s, replacement/finish 1.82 s;
the >1 s cases log #4667 bound 2.5 s. Still missing focused proofs: enemy-AI recipient with a prior
player cursor, and inactive/stale request pending reset after `finish`/`begin`; code guards exist but
these are not claimed as tested.

Final hidden-vs-disabled correction: the three visual tests now boot two identical battles and compare
the same resolved action at the same tick, one with effects enabled and one disabled; no intervening
tick is used. Individual durations after this change: attack 1.83 s, heal 1.56 s, support 1.63 s,
stance-only 0.77 s, replacement+finish 1.53 s; all >1 s cases fit the #4667 2.5 s exception.
Still missing: focused enemy-AI/prior-target and inactive/stale-request tests; implementation guards
are present, but those two cases are not claimed as proven.

Fast-test exception is now logged in `docs/guardrails.md` Current logged exceptions (not only the
test/story/issue): fast-test, battle-action-effects screen cases, bound 2.5 s, enhancement #4667.
Measured same-tick dual-battle durations: attack 1.97 s, heal 1.92 s, support 1.94 s; stance-only
0.98 s; replacement/finish 1.76 s. Tests now assert equal state ticks before pixel comparison, the
caster stance is present exactly once at its slot, and the first one-shot still holds its last frame
before replacement.

Final action-effect tests (9/9, core test typecheck clean): legal attack/heal/support, stance-only,
replacement/finish, stale-cursor slot resolution, inactive rejection, begin reset, and a real enemy
`performAi` special after a prior player cursor. Final durations: attack 1.91 s, heal 1.59 s,
support 1.67 s, stance 0.77 s, replacement/finish 1.56 s; probes 0.53–0.73 s. The fast-test exception
is logged in docs/guardrails.md with the harness-contract reason, bound 2.5 s and #4667.

Final probe pass: real `performAi` special after a stale target cursor reaches a player slot (0.63 s);
inactive hook rejection (0.51 s); begin reset probe (0.62 s, seeds pending before finish as noted by
review); stale slot 0.57 s. Core test typecheck passes; action-effect suite 9/9. Note: the begin test
still seeds the pending request before finish, so it does not yet prove reset of a request queued
after finish; that stricter case remains a known gap.

Final action-effect proof pass (9/9, typecheck clean): AI uses the real player target menu, performs
its special, and the effect matches the exact damaged actor's slot; begin reset is seeded after
finish and waits for the post-begin marker; inactive rejection asserts the return and pending field;
same-tick dual captures, stance-once, exact coords, final-frame hold, replacement and cleanup all
pass. Durations: attack 1.88 s, heal 1.60 s, support 1.67 s, stance 0.78 s, replacement 1.54 s;
stale/inactive/begin/AI probes 0.51–0.75 s. No known action-effect proof gaps remain.

Draw-list optimization attempted and landed: the three visual tests now compose the same resolved
state twice at one simulation tick through `engine.advance(0)` with only effect visibility toggled;
no second battle boot. Attack fell from ~1.88 s to 1.02 s, heal to 0.89 s, support to 0.88 s. Only
attack (1.02 s, over by ~20 ms) and replacement/finish (1.56 s, two actions + teardown) remain under
the narrowed #4667 exception bound 2.5 s. The duplicate late `begin()` reset was removed, keeping the
early reset; lifecycle tests still pass. Core test typecheck passes; action-effect suite 9/9.

Optimization measured: same-state draw-list recomposition cut attack to ~1.02 s (consistently
1.02–1.03 s), heal 0.89 s, support 0.88 s. Replacement waits now stop at the final-frame boundary and
next command, measuring 1.69 s. Attack/replacement remain under the logged #4667 2.5 s exception;
going below 1 s needs a persistent/pre-booted battle fixture or shared engine, breaking the
battle-ui rig's per-test ownership/reset contract. Exception ledger updated with that exact reason.

Lifecycle proof tightened: after reaching the first effect's final frame, the test waits for the next
command and only then asserts the original animation ID is still present, frame == frames-1, and its
normal duration has elapsed before the second action. Faster-design attempts are logged in the
guardrails exception entry: draw-list same-state recomposition landed (attack 1.9→1.0–1.3 s),
settle/menu-tick removal failed readiness, shared pre-booted fixture would break per-test rig
ownership/reset. Replacement/finish now measures 1.61–1.71 s.

Final measured run after the lifecycle hold fix: attack 1.03 s, heal 0.90 s, support 0.88 s,
stance-only 0.77 s, replacement/finish 1.39 s; suite 9/9; core test typecheck clean.

Theme subset installer design sent to StarterOpening: optional `selection` on theme pack manifests maps
dependency pack ids to manifest file paths; `planContentInstall` filters dependency files for themes,
refuses unknown paths, and keeps library/demo union behavior. Exact branch/interface awaits the opening
owner; no fake files or provider change is made in this branch.

Theme subset install implemented on accepted provider head 8ae7432e6b: `demo-theme-props` carries
`selection` maps of exact dependency manifest paths (12 selected icons, all selected effect frames and
clips, playable atlas PNGs; tkrpack paths are export-stripped and not selected). A full root or
unrestricted dependency edge still wins over the subset. Added a provider-level `planContentInstall`
test using the shipped content: selected icon present, unselected icon absent, dependency notice
present, theme Media file present, verification succeeds, unknown path refused. The missing shipped
creator selector is #4672 for 33.11 and is not faked here.

StarterOpening independently reviewed coordinated commit 4e6270905a (descendant of accepted provider
8ae7432e6b): generate --check ok, content-pack tests 14/14, editor-model test typecheck clean; actual
shipped theme creates/exports selected icons and rune-seal.anm, omits duck-rubber, includes notices and
Media. No scoped provider defect. PR #4560 stays draft and retargeted to feat/4380-starter-opening;
landing order is the parent's call; #4672 remains 33.11.

Authoring install landed on the opening provider at 9945e12ee4: optional theme `authoring` path maps
permit exporter-stripped editor-only files (`.tkrpack`), union with runtime `selection`, installed for
editor discovery and omitted from the runtime ZIP. The demo theme now authoring-selects the four prop
stamp packs (vehicles, street props, lighting, world-props additions); the BUNDLED_CATALOG integration
test asserts exact install bytes including the stamps, exact runtime ZIP bytes excluding them, and their
presence on disk. Theme-only projects can place the named props; #4672 remains the 33.11 selector gap.

Second PropsPackReview pass: the BUNDLED_CATALOG test now fails when `selection` is absent and checks
the intended inventory independently (twelve icons, eight clips, 48 frames, four atlases, four stamps),
so dropping a clip or icon cannot pass. The theme index now states that installed stamp collections are
the complete released pack documents and its named vehicle/prop lists are recommendations, not an editor
filter. Integration is held pending a corrected opening provider head (native tkrpack/atlas validation).

Final integration on accepted opening 00bf81b80: full props/action assets restored from backup
324f7c6911, with the authoring stamps and BUNDLED_CATALOG proof. The theme test independently asserts
12 icons, 8 clips, 48 frames, 4 atlases, 4 stamps and 84 installed files; exact install/ZIP path sets and
bytes; all notices; stamps on disk and absent from the ZIP; source atlases exported. A real installed
street-prop stamp and its installed atlas round-trip through lowerScenePackImages into one placed image.
#4683 maps the authoring defect; #4672 remains the separate 33.11 selector gap.

Traditional extras split (owner ruling, via SceneryVisualFix): the stone well and wooden cart are less
futuristic than the Demo's modern-fantasy baseline, so they are no longer part of the Demo theme. The
released twelve-prop sheet is now `world-props-additions` (ten modern props, the well and cart cells
cleared) plus the new library pack `traditional-extras` (the well and cart, with their pixels, anchors,
footprints and walk-behind unchanged and the same recorded generated source). The theme no longer
recommends the well, and the extras pack is not a theme dependency, so installing the Demo theme writes none
of its files. The bundled-catalog test pins the three extras files, the Demo-theme exclusion, the extras
installing on their own, and both pieces placing from the extras atlas. Standalone candidate art for the
same objects keeps its own source and rights records and is not part of this pack. A modern trailer/wagon and
other optional suggestions are not required assets.

Extras documentation (PropsPackReview): the traditional-extras notice and compatibility note now carry the
E-30 rule (put the prop, its under vector and the actor on one tile-free objects layer above the ground), and
the property sources name the exact retained prompt (`candidates/world-props-1/props.prompt.txt`) and the
retained pre-split atlas by path and digest (`9300fa26…`) instead of a placeholder path. The CC0 rights
limitation and OpenAI terms are unchanged. The walk-behind layering itself is covered by the occlusion proof,
which still renders the well and cart from the extras stamp behind and in front of the actor.
