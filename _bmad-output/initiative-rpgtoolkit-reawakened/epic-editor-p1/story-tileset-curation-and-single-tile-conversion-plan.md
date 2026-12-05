---
type: feature
title: "Tileset curation and single tile conversion"
ticket: 5
created: 2026-12-04
status: ready-for-dev
baseline_revision: "2dd98dc3938edaf30dd97743d3d2ba8a2acac466"
route: full
route_source: auto
risk: high
review: thorough
review_source: auto
lenses_ran: []
review_loop_iteration: 0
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
- [ ] Review and merge the curation spec, ADR 0022 amendment, animation-authoring recovery contract and T-38 link before implementation. These are new authoring choices, not undocumented legacy claims.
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
