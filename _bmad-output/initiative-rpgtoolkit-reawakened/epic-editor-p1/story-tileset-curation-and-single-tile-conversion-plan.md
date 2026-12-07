---
type: feature
title: "Tileset curation and single tile conversion"
ticket: 5
created: 2026-12-04
status: in-review
baseline_revision: "2dd98dc3938edaf30dd97743d3d2ba8a2acac466"
route: full
route_source: auto
risk: high
review: thorough
review_source: pinned
lenses_ran: [CurationLifeBlind, CurationLifeEdges, CurationLifeProof, CurationLifeIntent, CurationFormatsBlind, CurationFormatsEdges, CurationFormatsProof, CurationFormatsIntent, CurationFinalLifetime, CurationFinalFormats-2, CurationFinalSurface-2, CurationFinalAcceptance, CurationCorrectiveBlind, CurationCorrectiveEdges, CurationCorrectiveProof, CurationCorrectiveIntent, CurationClosureBlind, CurationClosureEdges, CurationClosureProof, CurationClosureIntent]
review_loop_iteration: 5
context:
  - "{project-root}/docs/spec/editor/tileset-curation.md"
  - "{project-root}/docs/spec/formats/native-tileset.md"
  - "{project-root}/docs/spec/editor-animation-authoring.md"
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The shared artwork editor can draw tiles but cannot safely curate two sets or convert batches of single-tile files. Legacy positions affect consumers; native positions must not become identity.

**Approach:** Stage two-set edits through the existing browser, disclose known and uncertain uses, then publish a reviewed, recoverable change. Implement the Reawakened interaction rules in `docs/spec/editor/tileset-curation.md`; preserve existing format and conversion contracts.

## Boundaries & Constraints

**Always:** Same owning game; draft-only changes until confirmation; registered commands; live version and inventory guards; canonical per-file checkpoints; plain known/unknown impact; web and packaged VS Code paths. Native paths, cels, source rectangles, saved-brush viability and output-slot high-water marks remain authoritative. Preserve unrelated native text and plugin bytes. Follow Connected Editor sheet-first layout and narrow-width stacking.

**Never:** Second browser, document lifecycle or format family; cross-file atomic-save promise; implicit resize/quantization, numeric-reference rewrite, ISO inverse conversion, ownership move, arbitrary-owner selection, or new managed PNG publication. Transfer inserts a copy with a new native identity and leaves the donor unchanged.

## I/O & Edge-Case Matrix

| Scenario | Input / state | Expected behavior |
|---|---|---|
| Legacy curate | Insert/delete/blank/move/drag/dedupe | Preview exact ordered blocks and resulting indices; first exact duplicate survives. |
| Conversion/export | Wildcard GPH batch; TST↔TST, TST→ISO, ISO↔ISO; TST→GPH | Reviewed stable order; exact conversion across differing details; 16/32-pixel GPH export; donors/residue preserved. |
| Refusal | Invalid numeric GPH, empty match, bad storage tuple, size/colour mismatch, unsupported direction, >32767 tiles | Located reason; neither draft partially changes. |
| Native curate | Reorder, duplicate, transfer still/animated members | Stable original paths/slots; new copy identities; appended per-cel allocations; exact tile bytes. |
| Native refusal | Invalid ownership, incompatible output, high-water overflow, broken saved-brush footprint | No mutation; validate unused palettes too, through slot/encoder/brush providers. |
| Stale/cancel | Dirty/pending input, edit-undo, project/owner/path change, cancelled review | Before capture: no mutation. After capture: honest pending/failed record and guarded unsaved buffer, fresh review required. |
| Partial save/recovery | Failure, edit-Undo, new saved/unsaved consumer, unreceipted match | Fresh original-game review; retain slots/tombstones and dependent membership; no generic replay or false receipt. |
| Presentation | Empty set, display width, keyboard/drag, compact viewport | Same command semantics; view-only changes; no overlap or hidden focused control. |

</frozen-after-approval>

## Code Map

- `packages/core/src/formats/{tileset,single-tile,resolver}/` — reuse codecs, GPH runtime colour interpretation and resolved numeric references; no new decoder.
- `packages/editor-model/src/{reserved-folders,tileset-art-iso-conversion,tile-source-preview}.ts` — shared inventory, permanent conversion and previews; strict authoring validation wraps compatibility decoding.
- `packages/native-data/src/{tileset,terrain-art-references,splice}.ts` — current standalone palette, reference ranges and surgical text edits; existing writer is not a preservation-safe mutation API.
- `packages/editor-model/src/{workspace,checkpoint-groups,document-history}.ts` — accepted replacement, canonical schema-4 recovery and durable per-path review protection; no side store.
- `packages/editor-model/src/{scene-terrain-build,scene-tile-slots,scene-tile-encoder,native-region-brush,terrain-scene-project}.ts` — slot/output/brush providers; add a complete ownership check rather than assume the scene checker covers unused identities.
- `packages/editor-ui/src/{tileset-browser,terrain-scene-view,command-scope,shell}.tsx` and `mount.ts` — shared legacy/native entry points and registered commands.
- `packages/editor-ui/src/{checkpoint-view,document-history-view}.tsx` and `packages/host-vscode/src/{animation-commands,history-command}.ts` — recovery consumers must route schema 4 to fresh review.
- `packages/host-web/src/{index,terrain-scene}.ts`; `packages/host-vscode/src/{custom-editor,document-bridge,native-terrain-text-editor}.ts`, `webview.tsx` and `terrain-scene-webview.tsx` — actual legacy/native receiving paths and validated authority, not only the ordinary editor bridge.

## Tasks & Acceptance

**Execution:**
- [x] Independently review and commit the curation spec, ADR 0022 amendment, animation-authoring recovery contract and T-38 link before implementation. These are new authoring choices, not undocumented legacy claims. Merge the docs-first PR before merging implementation.
- [ ] New `packages/editor-model/src/tileset-curation-legacy.ts` and tests — staged slot operations, exact transfers, strict GPH authoring import/export, residue and independent index oracles.
- [ ] New `packages/native-data/src/tileset-edit.ts`, `packages/editor-model/src/tileset-curation-native.ts` and tests — surgical text edits, exact-byte copies, complete ownership/slot/encoder checks and saved-brush preflight.
- [ ] New `packages/editor-model/src/tileset-curation-impact.ts` and `tileset-curation.ts`, package exports — scoped inventories, native-scene legacy fields, immutable reviews, monotonic live authority and progress-aware publication.
- [ ] `checkpoint-groups.ts`, `document-history.ts`, `workspace.ts` and recovery consumers above — schema-4 original-game metadata/coverage, guarded mixed writes, persistent structural history protection and reviewed remaining/inverse operations. Preserve old wire shapes and unrelated current edits; palette-inverse receipt precedes tile deletion.
- [ ] New `packages/editor-ui/src/tileset-curation-panel.tsx` and `tileset-curation.css` imported by `tileset-browser.css`; shared entry points, commands and host/bridge bindings — two-pane draft/review/recovery UI.
- [ ] Focused package tests; new `tools/browser/tests/editor-tileset-curation.spec.ts`; packaged extension proof in `tools/editor-vscode-test/` wired through `web-proof.ts`/`run.mjs` — actual save/reopen, consumer output and visual comparison.

**Acceptance Criteria:**
- Given saved legacy sets, when every operation and supported conversion is confirmed and reopened, then independently expected indices and board/browser pixels match; donors and destination residue remain unchanged. Reopen 16/32-pixel GPH exports and verify detail, colour and transparency.
- Given native consumers, when reordering, duplicating or transferring copies, then original paths, timing, geometry, source bytes and slots remain unchanged; new allocations follow authored-cel order. Reprepare and stamp saved brushes through the real provider, not just display old placements.
- Given staged edits, when cancelled/refused before capture, then source, history and recovery inventory stay identical. After capture or accepted-but-unsaved replacement, report the actual record/buffer and require fresh authority; successful structural publication starts fresh working Undo.
- Given partial publication or restart, when requesting recovery, then original-game authority and current inputs are reviewed; saved slots/high-water and new consumers' dependent memberships survive. An unreceipted matching file is not automatically owned.
- Given either host at wide/compact widths, when using pointer, keyboard or palette, then controls remain usable and board → artwork → board selection/cancellation/refresh stays coherent. Prove the actual packaged native-scene route too, including a non-brush palette selected directly from inventory.

## Implementation Notes

## Plan Change Log
- 2026-12-04: Rebased the old placeholder against `2dd98dc3938edaf30dd97743d3d2ba8a2acac466`; made conversion, identity, publication and recovery choices explicit.
- 2026-12-04: Independent contract review corrected the draft before implementation. Removed unrequested cross-set ownership Move; transfer remains insertion of a copy, preserving the original acceptance scope.
- 2026-12-04: Both independent contract reviewers approved the corrected docs-first plan. Proceeding under the user's standing instruction to use best recommendations and deliver/merge asynchronously; no unresolved owner choice. Implementation acceptance remains open.
- 2026-12-04: Implementation may proceed from reviewed docs commit `158e1b93ca41c0f8d413a7740cc817b31213e960` on its separate implementation branch while docs PR #4396 repeats failed CI jobs. Unrelated VS Code modal failure #4398 and Android WebView failure #4055 remain tracked separately. This changes scheduling only: G7's separate docs-first commit, frozen acceptance, independent implementation review and protected merge gates remain required.


## Review Triage Log
These are draft-contract/plan gaps, not claimed regressions in merged code. `N` identifies CurationNativeContractReview and `L` CurationLegacyContractReview.

| Finding | Disposition |
|---|---|
| N1: inverse erases allocations | Accepted: retain legacy saved slots and native trailing tombstones. |
| N2: intermediate ownership blocks repair | Move-specific path removed; damaged recorded targets still require explicit candidate-graph recovery. |
| N3: kept tile loses owner after a new use | Accepted: protect/refuse the dependent tile-membership-allocation inverse together. |
| N4: reciprocal ownership cycles | Removed unrequested Move; copies leave donors unchanged and use an acyclic dependency order. |
| N5: checker falsely credited with global ownership | Accepted: complete inventory validation belongs to the curator, including unused identities. |
| N6: generated references change | Copy preserves prior output slots/names; generated legacy targets are excluded from direct curation. |
| N7: receiving authority and Undo gaps | Accepted: guarded executor, structural history barrier, refuse unsupported open text targets. |
| N8: missing durable owner and live revision | Accepted: schema-4 owner paths, document-instance/revision pins and membership rechecks. |
| N9: unused output not validated | Accepted: direct slot planning and sample encoding, including unused/transparent cels and high-water. |
| N10: saved brush becomes unpreparable | Accepted: provider preflight and fresh prepare/stamp proof; refuse invalidating changes. |
| N11: preservation test is not byte-level | Accepted: on-disk text/tile assertions plus both mandated regeneration negative controls. |
| L1: saved brush footprint breaks | Accepted with N10; valid footprint changes require acknowledgement. |
| L2: initial index edit conflated with recovery | Accepted: explicit initial Delete/Dedupe is separate from no-shrink recovery. |
| L3: intermediate native Move | Move removed; own receipted writes remain valid progress, not stale-input failures. |
| L4: legacy references missed in native scenes/GPH | Accepted: include those fields and replacement consumers in impact inventory. |
| L5: native picker routed as legacy bitmap | Accepted: existing native-brush inventory/session feeds the shared curator. |
| L6: permissive GPH becomes lossy authoring input | Accepted: strict lexical/range/count validation before expansion, runtime compatibility unchanged. |
| L7: same-depth palette and storage tuples | Accepted: every differing detail converts exactly; validate extension/version/detail. |
| L8: trailing residue lost | Accepted: each destination keeps its own residue, including an empty result. |
| L9: export/order proofs absent | Accepted: explicit export AC, independent indices, asymmetric ISO and zero/exact-limit/overflow cases. |
| L10: browser fixture mistaken for extension | Accepted: packaged proof with real saved output, not browser mock alone. |
| N12: inverse deletion order unspecified | Accepted: palette removal/tombstone receipt precedes dependent tile deletion. |
| N13: unregistered targets lack documented coverage | Accepted: narrow schema-4 coverage with capture/size refusal, ordinary coverage unchanged. |
| N14: valid intervening edits overwritten | Accepted: preserve unrelated current text or refuse the dependent inverse. |
| N15: boundary legacy references omitted | Accepted: include floor walkable references with located impact/recovery evidence. |
| N16: non-brush palette cannot enter curator | Accepted: selected inventory candidate, not successfully prepared brush. |
| L11: timeline/named history bypass | Accepted: persistent per-path review protection survives group deletion; test same-count reorder. |
| L12: actual native host transport omitted | Accepted: terrain-scene web mount and native-terrain VS Code text/webview paths. |
| L13: absence check overclaims exclusivity | Accepted: exclusive create where available; otherwise established single-user/non-atomic warning and serialization. |
| L14: refusal/save outcomes conflated | Accepted: distinguish pre-capture, recorded refusal and accepted-but-unsaved buffer; guard later Save. |
| L15: export replaces batch donor | Accepted: reject all input aliases as export destinations. |


## Design Notes

Native `tiles[]` names standalone documents; old region/local-ID wording is not a new format requirement. Copies reuse existing artwork and do not wait on #3858. Native transfer does not move ownership. Curation uses the canonical checkpoint store with explicitly reviewed structural recovery; it never routes old authorization through generic replay. Source text and slot numbers are preserved, not regenerated from presentation order.

## Verification

- Run focused native-data/model/UI tests and directly affected checkpoint, workspace, slot, native-brush and host callers; individual ordinary tests stay under one second.
- `pnpm exec tsc -b packages/editor-ui packages/host-web packages/host-vscode`; relevant test typechecks; `pnpm exec tsc -p tools/browser/tsconfig.tests.json`; changed-file ESLint.
- Targeted web-host Playwright and packaged `tools/editor-vscode-test` curation proofs, paced one worker. Compare actual wide/compact screenshots with the interactive Connected Editor reference.
- Negative controls: stale guards, native slot renumbering, generic replay, value round-tripping and parsed-tree reprinting must make their corresponding proofs fail.
- Stock-backed #1730 preflight and ticket-store validation; independent thorough review, protected PR checks, then merge. #1730 stays open until every acceptance row is proven.

## Dependencies

13.4 (#1729), 13.23 (#2322), 27.13 (#1848), 12.16 (#1851) are closed at baseline. T-38 maps to CAP-16. The #2322 implementation merged in #4339 and its final evidence in #4363. Full Epic 30.3 navigation and #3858 publication remain separate.

## Code Review

### 2026-12-05 — initial implementation review

0 decision-needed, 35 patch roots, 0 defer, 0 rejected. Eight independent reviews produced 85 findings; each was accepted as a patch before grouping duplicate causes. Three additional integration findings bring the total to 35 roots. The findings concern the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`, not regressions already merged into main. Apply every patch under the user's standing autonomous-delivery instruction; no acceptance criterion or owner choice is changed.

#### Individual dispositions before grouping

Every identifier below has the individual verdict **accepted / patch**. Reviewer-local numbering follows the order of its returned findings, including the proof reviewers' “Other findings.” Each maps to the separately tracked root below; repeated reports are not rejected or silently discarded.

| Reviewer | Individual finding → root |
|---|---|
| CurationLifeBlind | 1→R02; 2→R04; 3→R15; 4→R06; 5→R03; 6→R05; 7→R01; 8→R07; 9→R11; 10→R09; 11→R13; 12→R14; 13→R16; 14→R08 |
| CurationLifeEdges | 1→R01; 2→R02; 3→R03; 4→R04; 5→R05; 6→R06; 7→R07; 8→R08; 9→R09; 10→R10; 11→R11; 12→R12; 13→R13; 14→R14 |
| CurationLifeProof | 1→R34; 2→R04; 3→R05; 4→R03; 5→R01; 6→R07; 7→R09; 8→R12; 9→R11 |
| CurationLifeIntent | 1→R02; 2→R18; 3→R03; 4→R04; 5→R05; 6→R11; 7→R07; 8→R12; 9→R16; 10→R17 |
| CurationFormatsBlind | 1→R19; 2→R20; 3→R21; 4→R22; 5→R23; 6→R24; 7→R25; 8→R26; 9→R27; 10→R29; 11→R28 |
| CurationFormatsEdges | 1→R20; 2→R21; 3→R22; 4→R19; 5→R25; 6→R18; 7→R26; 8→R23; 9→R24; 10→R28; 11→R29; 12→R31 |
| CurationFormatsProof | 1→R18; 2→R30; 3→R20; 4→R21; 5→R22; 6→R19 |
| CurationFormatsIntent | 1→R19; 2→R20; 3→R22; 4→R21; 5→R23; 6→R24; 7→R28; 8→R18; 9→R26 |
| Integration findings | R32: unsaved native graph authority; R33: absent host callback; R35: unreleased busy state |

#### Patch roots

- [ ] [Review][Patch] R01: consistent project-lock/checkpoint-queue order — #4404 [`checkpoint-groups.ts:1382–1387`].
- [ ] [Review][Patch] R02: advance pins through verified saved-Undo retirement — #4405 [`workspace.ts:499–524`].
- [ ] [Review][Patch] R03: retain the selected timeline entry as `restores` — #4406 [`tileset-curation.ts:399–405`].
- [ ] [Review][Patch] R04: full authority at the receiving/storage boundary, including inventory changes between receipts — #4407 [`checkpoint-groups.ts:1040–1067`].
- [ ] [Review][Patch] R05: unconditional exact-before check after final editor settlement — #4408 [`workspace.ts:479–490`].
- [ ] [Review][Patch] R06: block old-schema generic Apply/Retry on protected targets — #4409 [`checkpoint-groups.ts:867–874`].
- [ ] [Review][Patch] R07: clear pending state only when its failed buffer is discarded — #4410 [`workspace.ts:282–285,386–392,802–813`].
- [ ] [Review][Patch] R08: forward native creation recovery validation — #4411 [`workspace.ts:605–609`].
- [ ] [Review][Patch] R09: original-owner pending-buffer listing and discard — #4412 [`tileset-curation.ts:536–567`].
- [ ] [Review][Patch] R10: recheck Save As source after dialogs and settlement — #4413 [`workspace.ts:915–918`].
- [ ] [Review][Patch] R11: retain failed draft with fresh-recovery-only authority — #4414 [`tileset-curation.ts:470–479`].
- [ ] [Review][Patch] R12: persist manifest before protection; require protection before publication — #4415 [`checkpoint-groups.ts:679–680`].
- [ ] [Review][Patch] R13: apply history protection only to selected files — #4416 [`checkpoint-groups.ts:1242–1248`].
- [ ] [Review][Patch] R14: release completed/failed/deleted live authority — #4417 [`checkpoint-groups.ts:1152–1162`].
- [ ] [Review][Patch] R15: canonical persisted Before distinct from accepted buffer evidence — existing #4403 [`tileset-curation.ts:353–359,468–469`].
- [ ] [Review][Patch] R16: ordered decoded GPH and converted ISO preview before insertion — #4418 [`tileset-curation.ts:283–301`].
- [ ] [Review][Patch] R17: disclose former tile identities in the new slot order — #4419 [`tileset-curation.ts`, review order labels].
- [ ] [Review][Patch] R18: forward native scene and allocation uses to public review and UI — #4420 [`tileset-curation.ts:365`].
- [ ] [Review][Patch] R19: preserve saved legacy slot floors and indices in inverse — #4421 [`tileset-curation-recovery.ts:277–281`].
- [ ] [Review][Patch] R20: keep copied tile, membership and allocations together when inverse is unsafe — #4422 [`tileset-curation-recovery.ts:212–219`].
- [ ] [Review][Patch] R21: protect generated allocations used by legacy consumers — #4423 [`tileset-curation-recovery.ts:206–219`].
- [ ] [Review][Patch] R22: scan saved and unsaved same-path scene versions independently — #4424 [`tileset-curation-impact.ts:127–130,278`].
- [ ] [Review][Patch] R23: adopted copies are unchanged prerequisites, never owned creations — #4425 [`tileset-curation-recovery.ts:133–136,234–239`].
- [ ] [Review][Patch] R24: preserve intervening native member positions — #4426 [`tileset-curation-recovery.ts:291–300`].
- [ ] [Review][Patch] R25: workspace-root native identity without legacy path expansion — #4427 [`tileset-curation-impact.ts:32–37`].
- [ ] [Review][Patch] R26: use real planner naming to scan generated TAN consumers — #4428 [`tileset-curation-impact.ts:232–239`].
- [ ] [Review][Patch] R27: validate native scene ownership and terrain links before filtering — #4429 [`tileset-curation-impact.ts:295–311`].
- [ ] [Review][Patch] R28: preserve block record separators at EOF — #4430 [`packages/native-data/src/tileset-edit.ts:63–74`].
- [ ] [Review][Patch] R29: retain the sequence marker in cel-first slot retirement — #4431 [`packages/native-data/src/tileset-edit.ts:180–186`].
- [ ] [Review][Patch] R30: asymmetric 16×16 GPH-to-ISO pixel/transparency proof — #4432 [`test/tileset-curation-legacy.test.ts:236–242`].
- [ ] [Review][Patch] R31: use the complete extension/version/detail tuple for repair eligibility — existing #4403 [`tileset-curation-recovery.ts:44–49`].
- [ ] [Review][Patch] R32: refuse unsaved native source authority and retain saved output claims — #4433 [`tileset-curation.ts`, native source and claim validation].
- [ ] [Review][Patch] R33: hide unavailable curation in loose scene views — #4434 [`packages/editor-ui/src/terrain-scene-view.tsx`].
- [ ] [Review][Patch] R34: assert the exact durable palette-written receipt before dependent deletion — #4435 [`test/checkpoint-groups.test.ts:136–175`].
- [ ] [Review][Patch] R35: release request busy state before later registered commands — #4436 [`packages/editor-ui/src/tileset-curation-panel.tsx`, request completion].

Paths without a package prefix are relative to `packages/editor-model/src/`, except `test/`, which is relative to `packages/editor-model/`. Line references name the frozen reviewed diff, not the corrected line positions. Each linked issue records the symptom and required fix proof. These integration corrections land with #1730, rather than becoming separately gated follow-on work.

#### Rejected

None.

### 2026-12-05 — independent corrective review

The fresh lifecycle, format, surface and ticket reviews found 56 remaining findings. Each is accepted below; repeated reports retain their existing issue rather than creating duplicate identities. New defects are #4438–#4464. The real browser run separately exposed omitted proof compilation and invalid fixture metadata (#4437 and #4438). These are blockers in this implementation, not deferred follow-on work.

| Finding | Disposition | Issue | Required correction | Frozen review evidence |
|---|---|---|---|---|
| life-1 | Accepted — patch | #4403 | Keep native repairs reviewable when persisted Before is malformed | `packages/editor-model/src/tileset-curation.ts:381–387` |
| life-2 | Accepted — patch | #4462 | Keep the review mismatch isolated during ordinary script restore | `packages/editor-model/src/checkpoint-groups.ts:629–632` |
| life-3 | Accepted — patch | #4421 | Retain saved trailing slots when inverting a legacy append | `packages/editor-model/src/tileset-curation-recovery.ts:325–333` |
| life-4 | Accepted — patch | #4405 | Record a successful curation write even when newer edits arrive | `packages/editor-model/src/workspace.ts:580–590` |
| life-5 | Accepted — patch | #4414 | Allow discarding the accepted buffer after publication fails | `packages/editor-ui/src/tileset-curation-panel.tsx:80–80` |
| life-6 | Accepted — patch | #4446 | Do not cache a closed scene panel's authority for the whole game | `packages/host-vscode/src/tileset-curation-host.ts:45–51` |
| life-7 | Accepted — patch | #4406 | Route browser History selections into reviewed curation | `packages/editor-model/src/workspace.ts:792–801` |
| life-8 | Accepted — patch | #4413 | Apply the source pending-curation guard to VS Code Save As | `packages/editor-model/src/workspace.ts:1089–1094` |
| life-9 | Accepted — patch | #4410 | Clear pending curation when VS Code Revert actually discards it | `packages/editor-model/src/workspace.ts:1021–1027` |
| life-10 | Accepted — patch | #4463 | Require the reviewed storage callback before accepting an open-file receipt | `packages/editor-model/src/workspace.ts:573–583` |
| life-11 | Accepted — patch | #4407 | Invalidate reviews when exact project path spelling changes | `packages/editor-model/src/tileset-curation-project.ts:220–229` |
| life-12 | Accepted — patch | #4415 | Report protection-write failure as a captured recovery group | `packages/editor-model/src/checkpoint-groups.ts:706–710` |
| life-13 | Accepted — patch | #4456 | Validate stored curation snapshots before mutating targets | `packages/editor-model/src/checkpoint-groups.ts:1033–1042` |
| life-14 | Accepted — patch | #4403 | Let explicit fresh repair save an accepted buffer over partial bytes | `packages/editor-model/src/workspace.ts:563–582` |
| formats-1 | Accepted — patch | #4421 | Keep legacy recovery from deleting or moving saved slots | `packages/editor-model/src/tileset-curation-recovery.ts:325–333` |
| formats-2 | Accepted — patch | #4423 | Compare legacy references with the actual one-based retired slot | `packages/editor-model/src/tileset-curation-recovery.ts:251–254` |
| formats-3 | Accepted — patch | #4423 | Resolve retired generated outputs in the owning game's asset folder | `packages/editor-model/src/tileset-curation-recovery.ts:247–251` |
| formats-4 | Accepted — patch | #4403 | Validate the proposed native graph during explicit repair | `packages/editor-model/src/tileset-curation-impact.ts:105–119` |
| formats-5 | Accepted — patch | #4430 | Preserve a moved record's last byte when the palette ends at EOF | `packages/native-data/src/tileset-edit.ts:65–72` |
| formats-6 | Accepted — patch | #4460 | Preserve surviving flow records' comments during retirement | `packages/native-data/src/tileset-edit.ts:98–104` |
| formats-7 | Accepted — patch | #4459 | Preview the first timeline frame rather than the first authored cel | `packages/editor-model/src/tileset-curation.ts:579–583` |
| formats-8 | Accepted — patch | #4403 | Use strict GPH validation when deciding whether repair is allowed | `packages/editor-model/src/tileset-curation-recovery.ts:38–43` |
| formats-9 | Accepted — patch | #4458 | Do not count a generated TAN as its own external consumer | `packages/editor-model/src/tileset-curation-impact.ts:397–400` |
| formats-10 | Accepted — patch | #4421 | Do not replay an unapplied legacy shrink through Review remaining | `packages/editor-model/src/tileset-curation-recovery.ts:188–188` |
| formats-11 | Accepted — patch | #4422 | Retain unsafe inverse bundles before validating the candidate graph | `packages/editor-model/src/tileset-curation-recovery.ts:193–203` |
| formats-12 | Accepted — patch | #4461 | Withhold a pending native copy when its destination palette cannot recover | `packages/editor-model/src/tileset-curation-recovery.ts:275–282` |
| formats-13 | Accepted — patch | #4457 | Name the offending line for uncompressed GPH sample-count errors | `packages/editor-model/src/tileset-curation-legacy.ts:403–405` |
| surface-1 | Accepted — patch | #4464 | Reply to invalid curator requests instead of leaving the panel busy | `packages/host-vscode/src/native-terrain-text-editor.ts:394–403` |
| surface-2 | Accepted — patch | #4447 | Restore browser-state dispatch in the VS Code bridge | `packages/host-vscode/src/document-bridge.ts:570–575` |
| surface-3 | Accepted — patch | #4448 | Register normally opened documents with host save and settle callbacks | `packages/host-vscode/src/custom-editor.ts:1100–1106` |
| surface-4 | Accepted — patch | #4446 | Keep the owning-game port independent of the first scene tab | `packages/host-vscode/src/native-terrain-text-editor.ts:208–220` |
| surface-5 | Accepted — patch | #4449 | Reopen a cached curator session for history and recovery requests | `packages/editor-model/src/tileset-curation.ts:635–644` |
| surface-6 | Accepted — patch | #4418 | Show actual destination slots on pre-insertion preview rows | `packages/editor-model/src/tileset-curation.ts:606–610` |
| surface-7 | Accepted — patch | #4419 | Track legacy slot provenance through draft operations | `packages/editor-model/src/tileset-curation.ts:69–75` |
| surface-8 | Accepted — patch | #4437, #4439 | Make the browser legacy proof reach real curation assertions | `tools/browser/tests/editor-tileset-curation.spec.ts:81–88` |
| surface-9 | Accepted — patch | #4444 | Drive the packaged curation proof inside the board webview | `tools/editor-vscode-test/curation-proof.ts:69–76` |
| surface-10 | Accepted — patch | #4399 | Keep the displayed destination aligned with the pane being edited | `packages/editor-ui/src/tileset-curation-panel.tsx:49–54` |
| surface-11 | Accepted — patch | #4406 | Route protected named checkpoints to historical curation review | `packages/host-vscode/src/animation-commands.ts:67–76` |
| surface-12 | Accepted — patch | #4450 | Render curator previews without violating the VS Code image CSP | `packages/editor-ui/src/tileset-curation-panel.tsx:98–107` |
| surface-13 | Accepted — patch | #4451 | Expose the curator as the region used by host proofs | `packages/editor-ui/src/tileset-curation-panel.tsx:234–234` |
| surface-14 | Accepted — patch | #4434 | Pass actual owning-game curation capability to custom webviews | `packages/host-vscode/src/document-bridge.ts:745–751` |
| surface-15 | Accepted — patch | #4452 | Bind each recovery button to the checkpoint it is rendered under | `packages/editor-ui/src/tileset-curation-panel.tsx:257–257` |
| surface-16 | Accepted — patch | #4453 | Keep the current selection visible when paging a tileset | `packages/editor-ui/src/tileset-curation-panel.tsx:232–234` |
| surface-17 | Accepted — patch | #4442 | Sample preview pixels using Tiles-relative wildcard inputs | `tools/browser/tests/editor-tileset-curation.spec.ts:195–201` |
| surface-18 | Accepted — patch | #4454 | Allow explicitly declared root-layout games to use the VS Code curator | `packages/host-vscode/src/custom-editor.ts:1045–1049` |
| surface-19 | Accepted — patch | #4455 | Reinitialize standalone recovery webviews when they become live | `packages/host-vscode/src/tileset-curation-panel.ts:14–26` |
| surface-20 | Accepted — patch | #4406, #4409 | Route browser project recovery through the curator | `packages/editor-model/src/checkpoint-groups.ts:899–900` |
| surface-21 | Accepted — patch | #4445 | Acknowledge new-file creation and wait for publication in the proofs | `tools/browser/tests/editor-tileset-curation.spec.ts:184–191` |
| surface-22 | Accepted — patch | #4441 | Exercise the real native rebuild after leaving the curator | `tools/editor-vscode-test/curation-proof.ts:362–369` |
| tickets-1 | Accepted — patch | #4440 | Use the copied tile, not its palette, as the byte oracle | `tools/editor-vscode-test/curation-proof.ts:320–320` |
| tickets-2 | Accepted — patch | #4439 | Match the host proof to the TST-to-TST insertion flow | `tools/editor-vscode-test/curation-proof.ts:94–98` |
| tickets-3 | Accepted — patch | #4441 | Leave the native curator before using scene controls | `tools/editor-vscode-test/curation-proof.ts:367–369` |
| tickets-4 | Accepted — patch | #4442 | Use Tiles-relative wildcards in the browser proof | `tools/browser/tests/editor-tileset-curation.spec.ts:195–200` |
| tickets-5 | Accepted — patch | #4441 | Build the scene before reading generated native output | `tools/editor-vscode-test/curation-proof.ts:362–369` |
| tickets-6 | Accepted — patch | #4443 | Assert stamped cells against their numbered tile references | `tools/editor-vscode-test/curation-proof.ts:393–397` |
| tickets-7 | Accepted — patch | #4403 | Record both #4403 recovery proofs on the same ticket | `_bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/bug-review-persisted-bytes-behind-accepted-curation-buffers.md:20–29` |

The correction owners cover storage, workspace/host Save, session authority/provenance, recovery/impact, native text spans, shared panel commands, host bridges and browser recovery entry points. Full host/visual acceptance and the joined post-correction checks remain open; prior passing tests are not approval of this corrected snapshot.


### Joined host verification findings

| Issue | Evidence | Required closure |
|---|---|---|
| #4465 | The new tile-selection control failed the registered-command guard despite dispatching its registered command. | Classify selection correctly without adding an allowlist exception; run the guard and panel command tests. |
| #4466 | Saved tileset insertion changed slot 2 from blue to green while the open browser board still displayed blue. | Assert the changed composed pixel, open that exact tile in artwork, and return to the unchanged board in both actual hosts. |
| #4467 | Browser screenshots showed an unstyled curator; packaged VS Code requested `tileset-curation.css` and received 404. | Deliver the stylesheet in browser, offline and extension assets; inspect real wide/compact layouts and keyboard visibility against Connected Editor. |
| #4468 | The actual VS Code adapter correctly refused strict bounded reads, leaving ordinary curation inventory unreadable. | Separate size-checked ordinary curation inputs from strict managed-art reads. Do not falsely enable the global bounded capability or allow ordinary cached rasters to satisfy it. Pass the real packaged journey. |
| #4469 | The packaged proof seeded managed inputs before ordinary native copy and demanded a capability the host does not supply. | Share actual native copy/rebuild assertions across both hosts. Prove positive managed brush reorder/preparation/stamping in the browser and explicit unchanged-file refusal in packaged VS Code. |
| #4470 | The real browser rejected the managed fixture's indexed PNG before exercising native transfer. | Encode a genuine static 8-bit RGBA payload with the same exact pixels and matching content-addressed filename; retain production validation and pass the real browser managed-brush journey. |
| #4471 | The native proof's impact locator matches both saved and unsaved rows and fails Playwright strictness. | Assert each provenance-labelled row explicitly in the shared browser/packaged journey; do not hide ambiguity with a first-match selector. |
| #4472 | The actual browser reaches stamping but the completed stamp's anchor reset triggers pending-work cancellation and replaces success with a cancellation message. | Retire the settled controller before publishing its result; preserve cancellation of genuinely pending work. Prove normal-render completion, floor/selection cancellation and real saved brush pixels. |

The VS Code bounded-read restriction in `docs/editor-features.md:408–410` remains binding. A stat preflight followed by the public whole-file API cannot cap or interrupt its transfer, and must not be advertised as `readProjectBounded`.

Host acceptance follows the existing capability boundary, not invented parity: both hosts exercise the actual native non-brush inventory route and ordinary native copy/rebuild; the browser additionally proves managed-source brush preservation and a fresh stamp. Packaged VS Code must visibly refuse managed-source preparation/curation without mutation. This preserves the frozen intent and AC74/AC77; it does not authorize a new reader or defer a formerly supported capability.

### Final independent review at implementation checkpoint `9413e0d2c0`

Draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473) preserves the implementation; it is not approved for merge. Independent lifetime, native-format, surface and acceptance reviewers found the corrections below. Actual wide and compact screenshots also failed the intended sheet-first hierarchy: the board controls buried the utility, and narrow cells wrapped captions one character per line. A focused native dialog will keep the underlying board/gallery mounted while making the two working sets usable.

All findings are accepted within the frozen scope. These review defects are attached directly to Epic 13 and link back to #1730, keeping the story below GitHub's per-parent sub-issue limit. Each has a linked local bug ticket and belongs to the current sprint.

| Finding | Issue | Required correction |
|---|---|---|
| L1 | #4474 | Use ordinary checkpoint reads without weakening strict managed-art reads. |
| L2 | #4475 | Revalidate target ownership after write intent and at receiving storage. |
| L3 | #4476 | Require a real palette write receipt before dependent inverse deletion. |
| L4 | #4477 | Preserve pending curation provenance and Save guards through hot exit. |
| L5 | #4478 | Receipt successful writes independently of timeline-recording warnings. |
| L6 | #4479 | Preserve durable publication results when newer edits prevent pane refresh. |
| F1 | #4480 | Move YAML anchors with their native member records. |
| F2 | #4481 | Admit canonical shared managed payloads as pinned read-only dependencies. |
| F3 | #4482 | Validate generated animation destinations before publication. |
| F4 | #4483 | Group crop work without weakening composition budgets. |
| F5 | #4484 | Preserve standalone YAML sequence dashes during edits. |
| F6 | #4485 | Preserve surviving slot comments when retiring cels. |
| F7 | #4486 | Surface the actual failing GPH donor and physical EOF line. |
| S1 | #4487 | Prevent one live panel from mutating another panel's draft. |
| S2 | #4488 | Bind browser recovery dismissal and publication to its receiving lifetime. |
| S3 | #4489 | Establish a real native VS Code structural Undo boundary. |
| S4 | #4490 | Clear host dirty state when safely discarding a failed accepted buffer. |
| S5 | #4491 | Bind shelf curation to the current owning game and capability. |
| S6 | #4492 | Keep gallery/autotile rendering alive across curator entry and return. |
| S7 | #4493 | Refresh consumers after durable partial publication. |
| S8 | #4494 | Invalidate a selected brush whose saved numeric slot was removed. |
| S9 | #4495 | Give each pager its own pane and pending input. |
| S10 | #4496 | Recover the intended protected file rather than always the first. |
| S11 | #4497 | Keep confirmed group deletion without removing structural protection. |
| S12 | #4498 | Explain untouched numeric references and racing external-file overwrite. |
| A1 | #4499 | Recover the exact newly failed checkpoint and verify its owner/link. |
| A2 | #4500 | Prove warm board refresh and actual return before restart/navigation. |
| A3 | #4501 | Verify persisted asymmetric ISO pixels and both GPH sizes/transparency. |
| A4 | #4502 | Confirm, save and reopen deduplication through the actual curator. |
| A5 | #4503 | Verify generated TAN frames and an existing animated board consumer. |
| A6 | #4504 | Verify saved reversed membership and isolated non-brush entry. |
| A7 | #4505 | Check all outputs and complete checkpoint manifests after refusal. |
| A8 | #4506 | Reach and activate compact curator controls with real keyboard input. |
| V1 | #4507 | Give the curator a focused usable viewport at wide and compact sizes. |
| V2 | #4508 | Preserve readable thumbnail dimensions and captions. |

The next gate is joined post-correction verification, followed by both real hosts and fresh independent review. The earlier browser passes and implementation checkpoint do not waive any of these remaining checks.

### 2026-12-05 — Corrective review at `d8d6f3e204`

**Code review complete.** 0 decision-needed, 15 patch groups, 0 deferred, 2 rejected. Four independent lenses returned 29 individually triaged observations; no lens failed. The production checkpoint is pushed, but PR #4473 remains a draft. Locations below refer to the reviewed checkpoint. Corrections preserve the approved intent.

- [x] [Review][Patch] R4-1: Canonical nested TST/TAN paths — #4513, Blind [packages/editor-model/src/tileset-curation-native.ts:220]
- [x] [Review][Patch] R4-2: Retain generated-output claims through recovery confirmation — #4482, Blind/Edge/Proof/Intent [packages/editor-model/src/tileset-curation.ts:460]
- [x] [Review][Patch] R4-3: Preserve durable success when recapture fails — #4479, Blind/Edge [packages/editor-model/src/tileset-curation.ts:623]
- [x] [Review][Patch] R4-4: Synchronize model-driven pages without overwriting the other input — #4495, Blind/Edge [packages/editor-ui/src/tileset-curation-panel.tsx:186]
- [x] [Review][Patch] R4-5: Dismiss a denied local curator without changing its lease owner's draft — #4487, Blind/Edge [packages/editor-ui/src/tileset-browser.tsx:425]
- [x] [Review][Patch] R4-6: Keep split-webview Undo gesture namespaces independent — #4514, Blind/Edge/Proof [packages/host-vscode/src/custom-editor.ts:1289]
- [x] [Review][Patch] R4-7: Restore exact accepted-buffer authority through provider hot exit — #4477, Blind/Edge/Proof/Intent [packages/host-vscode/src/document-backup.ts:103]
- [x] [Review][Patch] R4-8: Abort brush reads and release the curator lease on close — #4515, Blind/Proof [packages/host-vscode/src/native-terrain-text-editor.ts:456]
- [x] [Review][Patch] R4-9: Separate build-lock keys from filesystem project identities — #4516, Edge [packages/editor-model/src/scene-build-ownership.ts:600]
- [x] [Review][Patch] R4-10: Migrate all host-proof consent controls — #4509, Proof [tools/editor-vscode-test/curation-proof.ts:158]
- [x] [Review][Patch] R4-11: Challenge both receiving Save authority windows independently — #4517, Proof [packages/editor-model/test/document-history.test.ts:544]
- [x] [Review][Patch] R4-12: Refuse deletion until a matching palette has a real write receipt — #4476, Proof [packages/editor-model/test/tileset-curation-recovery.test.ts:229]
- [x] [Review][Patch] R4-13: Challenge post-crop and post-review output guards independently — #4482, Proof [packages/editor-model/test/tileset-curation-native.test.ts:271]
- [x] [Review][Patch] R4-14: Exercise delivered, undelivered and superseded native Revert — #4490, Proof [packages/host-vscode/test/history-lifecycle.test.ts:327]
- [x] [Review][Patch] R4-15: Select the second protected file through Project recovery — #4496, Proof [packages/host-vscode/test/tileset-curation-host.test.ts:594]

#### Rejected

- False: broad partial-publication notifications do not imply a write receipt. Actual consumers reload stored bytes or invalidate previews; the Intent reviewer withdrew this observation.
- False: narrower source tests are not a false host-acceptance claim. This checkpoint explicitly leaves complete real-host verification open.

Host-proof integration defects are tracked separately: #4510 exposes shared helpers through package exports; #4511 delays the native fixture until after legacy restart/recovery; #4512 uses VS Code's native tab navigation rather than a browser-only return control. The checkpoint observer must retain complete manifests for #4499 and #4505, including protection and receipt fields.

The completed browser journeys and partial packaged-host progress do not waive these corrections. Each new evidence test needs an executed failing perturbation, restoration and passing rerun; both real hosts and a fresh independent review remain required before merge.

#### Post-correction verification

The joined narrow suite passes 345 tests with zero failures or skips; scoped production/test/proof type checks and ESLint pass. Executed negative controls challenge the receiving Save windows, native Revert, output claims, write receipts, page ownership, native text preservation and legacy refusal boundaries. The brush cancellation hook has no independent consumer-visible unit perturbation: disposal already prevents stale preparation from publishing. Do not count that redundant guard as an independently proven test.

The full packaged VS Code journey passes (`bg_1106`): warm board refresh, hot exit, explicit recovery choice, native accepted-buffer discard, later-checkpoint recovery without overwriting the newer donor, confirmed deduplication/reopen, asymmetric ISO conversion, both GPH sizes, native copy/rebuild, and unchanged-file capability refusals. Actual wide and compact screenshots were inspected against the Connected Editor direction. Removing the curator tile selector's specificity made the real-browser caption/thumbnail geometry assertion fail (`bg_1107`); the production selector is restored. Both browser journeys then pass (`bg_1108`, 57.3s and 10.1s), as does the browser proof type check; the linked ticket store validates 839 tracker IDs. Fresh independent review remains open.

Additional linked verification defects: #4518–#4523 strengthen native/legacy assertions without pinning incidental spelling; #4524 permits explicit fresh review of a recovered buffer after old save authority is revoked; #4525 makes the real proof resolve its mandatory hot-exit conflict. Existing #4444 and #4499 also cover retained-frame visibility and selecting the actual visible failed recovery row.

#4526 replaces an incidental five-second native publication deadline with bounded polling and backoff. The packaged proof passes without bypassing any write or confirmation; no production deadlock workaround was added.

### 2026-12-05 — Closure review at `cef66a19f1`

**Code review complete.** 0 decision-needed, 13 patch groups, 0 deferred, 8 rejected. All four independent lenses completed; 28 observations retain individual verdicts in the review record. The owner’s standing autonomous-delivery instruction authorizes applying the corrections without changing frozen intent. PR #4473 remains draft.

- [x] [Review][Patch] Recover a valid backup when its reviewed disk baseline is malformed — #4528 [packages/host-vscode/src/document-backup.ts:125–137]
- [x] [Review][Patch] Store hot-exit pixel payloads in bounded binary sections — #4529 [packages/host-vscode/src/document-backup.ts:25–33]
- [x] [Review][Patch] Avoid native Revert re-entry from its delivered callback — #4527 [packages/host-vscode/src/custom-editor.ts:1227–1233]
- [x] [Review][Patch] Ignore replies from superseded curator ports — #4532 [packages/editor-ui/src/tileset-curation-panel.tsx:184–193]
- [x] [Review][Patch] Reset the changed pane’s page input when its tileset changes — #4530 [packages/editor-ui/src/tileset-curation-panel.tsx:193–199]
- [x] [Review][Patch] Refresh pane drafts and history after accepted-buffer discard — #4531 [packages/editor-model/src/tileset-curation.ts:731–739]
- [x] [Review][Patch] Clear an individually failed pane refresh after durable publication — #4533 [packages/editor-model/src/tileset-curation.ts:614–633]
- [x] [Review][Patch] Check generated outputs before the legitimate provider rebuild — #4535 [tools/editor-vscode-test/native-curation-journey.ts:94–103]
- [x] [Review][Patch] Prove independent Undo through two real provider receivers — #4534 [packages/host-vscode/test/custom-editor-events.test.ts:46–56]
- [x] [Review][Patch] Prove pending brush cancellation and subscription cleanup on close — #4537 [packages/host-vscode/src/native-terrain-text-editor.ts:230–245,456–459]
- [x] [Review][Patch] Prove recovered discard stops after receiving-view revocation — #4536 [packages/host-vscode/src/document-backup.ts:291–295]
- [x] [Review][Patch] Challenge generated claims after recovery protection is written — #4538 [packages/editor-model/test/tileset-curation.test.ts:553–575]
- [x] [Review][Patch] Clear recovery conflict state after a receipted repair — #4539 [packages/host-vscode/src/document-backup.ts:297–299]

#### Rejected observations

- Blind 1 — false: BACKUP-2 belongs only to this unmerged PR. Pinned main `14fd5f8` writes bare/HELD-TEXT-1 backups, whose readability remains required; no shim for an unpublished checkpoint is required.
- Blind 5 — false: explicit discard returns to valid current persisted content. The receiving Revert checks the current buffer revision and receiver before and after reading; newer disk bytes are retained, not overwritten.
- Edge 1 — false: same unpublished-envelope boundary; the reviewer withdrew the compatibility claim.
- Edge 3 — false: current valid disk is an allowed discard destination; the reviewer withdrew and found no lost-newer-buffer sequence.
- Proof Other 1 — false: the comparison checkpoint’s BACKUP-2 is not a released backup contract; bare and HELD-TEXT-1 remain supported.
- Intent 1 — false as a defect: native tab navigation is the actual VS Code return route; that host has no browser-only Return to board control.
- Intent 2 — false as a defect: the approved capability boundary deliberately pairs browser positive managed-brush proof with packaged VS Code unchanged-file refusal.
- Intent 3 — false as a defect: the hot-exit shape changes only within the unpublished feature, not a released authored format or schema-4 checkpoint contract.

Fresh CI also found three type errors in the separate VS Code webview project (#4509). The retained ProjectLayout import, cross-project `.js` import and page-only close-message type are corrected; that exact webview project and both changed files’ ESLint pass. Future joined verification includes `tsconfig.webview.json`, not only the host project.

Parent correction review also found the underlying explicit-Revert dirty-state bug (#4540) and rejected a path-scoped admission workaround that bypassed live held-draft and authoritative-text guards (#4541). Both are in scope rather than deferred:

- [x] [Review][Patch] Clear rejected-buffer dirty state only after successful explicit Revert to valid persisted bytes — #4540 [packages/editor-model/src/binary-document.ts:960–987]
- [x] [Review][Patch] Remove the discard-path admission exception and retain new held-draft/external-text refusals — #4541 [packages/editor-model/src/tileset-curation.ts:140–153]

The UI corrections pass all 24 mounted panel tests, test TypeScript and focused ESLint. Removing the post-await receiver guard reproduced stale four-tile content replacing the current two-tile surface; removing the changed-set reset retained page `65` instead of `1`. Both mutations were restored before the passing checks. Joined real-host verification remains pending.

The model corrections pass all 91 lifecycle and curation tests, test TypeScript and focused ESLint. Explicit Revert only clears failed-write uncertainty for a valid persisted version different from the exact unreceipted attempted bytes; identical failed bytes remain untrusted. Invalid, missing, read-failed and stale-receiver cases retain protection. The path-scoped admission workaround is removed: new held drafts and authoritative text still refuse structural review. Removing the late generated-claim receiving check made the new post-protection test incorrectly publish; the guard was restored before the passing checks.

The native host slice passes 45 focused tests (each under one second), host source TypeScript and focused ESLint. Its new provider-level tests cover distinct Undo entries, mid-read receiver revocation, pending brush cancellation and receipted repair; negative-control evidence is being collected separately.

The first joined run passed 159 of 160 affected tests and all scoped typechecks, but exposed a panel recovery-discard integration mismatch (#4542), subsequently corrected below. GitHub refused another native child on #1359 because the parent reached its 100-sub-issue limit; #4542 is linked via this plan, its BMAD ticket and the Project board.

#4542 was a stale test expectation: explicit discard correctly exits recovery mode after restoring valid persisted content. The corrected panel test verifies the buffer and disk bytes, cleared recovery state, and a subsequent usable Blank action. Joined verification then passed all 160 affected model, UI and host tests, the separate VS Code webview project, production and test typechecks, and focused ESLint (`bg_1122`, 7.83s). Both real-host journeys passed after the generated-file negative control was restored (`bg_1116`, `bg_1124`).

Both real hosts now verify generated TST/TAN/board outputs are absent before and after curator publication, before provider rebuild; the browser and freshly packaged VS Code journeys pass (`bg_1116`, `bg_1124`). Injecting a generated TST after curator copy made the real browser proof fail at the pre-rebuild assertion; the mutation was removed before the passing run. The three provider negative controls were performed in a separate disposable copy and restored: document-wide Undo scope produced one entry instead of two; unguarded recovered Revert discarded the protected buffer; and removing disposal cancellation left both reader subscriptions attached. All 45 host tests passed after restoration.

### 2026-12-05 — Independent correction re-review at `1bf51670e8`

Both independent reviewers completed. The binary envelope, malformed-baseline recovery, receipted repair and native Revert re-entry boundaries are sound, but six correction groups require patches before merge:

- [x] [Review][Patch] Refuse curation discard of exact unreceipted failed-write bytes and retain the native guard — #4552 [packages/editor-model/src/workspace.ts:1026–1032]
- [x] [Review][Patch] Preserve unrelated staged drafts when discarding another accepted buffer — #4547 [packages/editor-model/src/tileset-curation.ts:731–747]
- [x] [Review][Patch] Remove failed-to-refresh panes from later review inputs — #4548 [packages/editor-model/src/tileset-curation.ts:612–627]
- [x] [Review][Patch] Reset out-of-range page input after accepted-buffer discard — #4549 [packages/editor-ui/src/tileset-curation-panel.tsx:194–201]
- [x] [Review][Patch] Prove authoritative-text refusal after fresh capture — #4550 [packages/editor-model/test/tileset-curation.test.ts:371–383]
- [x] [Review][Patch] Decode rebuilt donor animation sheet and verify referenced pixels in both hosts — #4551 [tools/editor-vscode-test/native-curation-journey.ts:100–107]

The draft PR stays blocked pending these fixes, their targeted checks and another review. GitHub's parent sub-issue capacity is exhausted; the six issues are linked by Project, this plan and BMAD tickets 183–188.

The joined correction run passes 162 affected tests, relevant production and test typechecks including the webview, focused ESLint, and BMAD validation (`bg_1132`). Both real hosts decode the rebuilt donor sheet and verify its three frame pixels (`bg_1133`, `bg_1134`). In a disposable copy, restoring unguarded native Revert produced the expected missing-rejection failure; the guard was restored before the passing provider test. A separate authority-check mutation made the fresh-capture refusal test fail. Final independent re-review and protected CI remain required.

### 2026-12-05 — Re-review at `bd5af1f2ea` and protected CI

Independent re-review confirms #4548–#4551, but #4552 remains open across hot exit after a failed retry, and native VS Code Revert may clear workbench dirty state before the provider refusal returns. #4547 also needs draft provenance: a newer same-path draft and unrelated Redo must survive, while the retained draft of a single multi-file failed publication must remain discardable. These are active merge blockers.

- [ ] [Review][Patch] Keep the accepted-buffer guard across failed retry and hot exit, and preserve native dirty state when Revert is refused — #4552
- [ ] [Review][Patch] Distinguish failed-publication draft from newer same-path, unrelated Undo/Redo and insertion work — #4547
- [ ] [Review][Patch] Restore all three forbidden dependency graph boundaries — #4563
- [ ] [Review][Patch] Target the actual document-switch confirmation in the existing shell proof — #4564
- [ ] [Review][Patch] Bound the full legacy browser curation proof under CI contention without weakening it — #4565

CI run `47527321613` observed the graph violations, shell test failure and legacy browser timeout. They are tracked in BMAD tickets 189–191 and the Project; Epic #1359 has reached GitHub's 100-child limit.

The model now checks persisted bytes against the accepted buffer at the reviewed read boundary even after hot exit; draft protection tracks failed-publication provenance and protects newer same-path changes, Redo and pending insertion work. Focused model tests pass and targeted negative controls fail as intended. A further native-host investigation found the workbench command can return before its dispatched provider callback settles; #4623 tracks the bounded completion handshake and real-host proof. Neither host fix is considered complete until the packaged workbench demonstrates honest dirty state and guarded completion.

- [ ] [Review][Patch] Await delivered native Revert completion with bounded refusal when no callback arrives — #4623

### Independent journal and model review

The packaged VS Code proof passed the separated refused-Revert recovery and authorized-discard journeys (`bg_1176`). Independent reviewers subsequently identified the following potential data-integrity defects; each remains open until verified and resolved. The GitHub Project and BMAD tickets 193–201 track them; the epic parent has reached its sub-issue limit.

- [ ] [Review][Patch] Preserve earlier unreceipted writes on reviewed discard — #4674
- [ ] [Review][Patch] Keep unrelated retained draft ownership across recovery — #4675
- [ ] [Review][Patch] Restore the receiving-view guard in the lifecycle regression — #4676
- [ ] [Review][Patch] Protect edits while reviewed save cleanup runs — #4677
- [ ] [Review][Patch] Preserve newer journal data against stale workbench backups — #4678
- [ ] [Review][Patch] Restore workbench dirty state for journal-only recovery — #4679
- [ ] [Review][Patch] Preserve journals across workspace-root changes — #4680
- [ ] [Review][Patch] Retire committed discards even if view refresh fails — #4681
- [ ] [Review][Patch] Keep workbench backups available when journal refresh fails — #4682

Independent correction re-review confirmed the original model findings were addressed, but identified a retry-provenance regression (#4689) and a possible cross-restart earlier-write gap. The journal review confirmed corrections for #4677, #4681 and #4682, and identified three further cases; journal-only native dirty state still needs a real-host close-prompt proof.

- [ ] [Review][Patch] Preserve retained-draft authority across its own failed retry — #4689
- [ ] [Review][Patch] Version Undo and Redo when selecting recovery snapshots — #4690
- [ ] [Review][Patch] Retain curation guards for workbench backups under another workspace root — #4691
- [ ] [Review][Patch] Retire migrated legacy journals without resurrecting discarded edits — #4692
- [ ] [Review][Patch] Preserve earlier unreceipted-write evidence through backup and restart — #4693
- [ ] [Review][Patch] Restore the curation proof checkpoint-reader interface — #4702
- [ ] [Review][Patch] Retain default VS Code proof traces while observing backup opens — #4703

The model re-review confirmed the retry-lineage and repeated unreceipted-write scenarios are addressed; targeted mutation controls failed when those guards were removed. Journal re-review confirmed the final cleanup-failure propagation correction. The joined model and host run passed 215 tests, and the proof typecheck and dependency graph passed. The packaged curation journey passed after the last host correction (`bg_1219`), including native-backup and journal-only recovery, dirty-close confirmation and authorized discard. The broader default workbench proof did not complete within its deadline; CI remains required before merge.

Pinned re-review of `52808418e2` found a further recovery ordering case: an older curation journal must not supersede a later ordinary workbench backup after cleanup fails. Tracked as #4717 and BMAD ticket 209; the PR remains draft.

Follow-on recovery review identified concurrent journal-branch isolation, semantic snapshot comparison and native cross-root Move cases, tracked as #4726–#4728.

Further branch-cleanup review found cross-window compare/delete races, incorrect precedence over a user-selected recovery branch, and a legacy migration resurrection case. These are tracked as #4734–#4736. The packaged journey also reopened dirty after an authorized discard (`bg_1250`); that failure remains open.

Snapshot-retirement review identified later-attempt identity, stale authorized snapshot, and native-backup restoration risks (#4738–#4740). The packaged discard journey still failed after the first retirement fix (`bg_1259`).

Follow-up review found native Revert revision races, unstable reconstructed edit identity and native workbench dirty-state handling (#4741–#4743). Packaged proof `bg_1261` failed earlier while opening the recovered tileset; the cause is under investigation.

The proposed automatic workbench reset introduced focus, Undo and failed-Revert hazards (#4744–#4746); it must not be used unsafely. Packaged proof `bg_1271` still reopened dirty after discard.

Further review found two concurrent-Revert risks (#4748–#4749). The unsafe automatic reset was removed; #4743 remains open because VS Code can still show a retired native backup as dirty. Packaged proof `bg_1274` timed out selecting Revert in the separate recovery window.

Review of the concurrent-Revert fix found that a successful reviewed Save can leave its old recovery journal active (#4755). The packaged proof `bg_1287` reached the second-window Revert but that view remained dirty.
