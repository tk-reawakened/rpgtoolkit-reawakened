---
type: feature
title: "Persistent editable artwork documents"
ticket: 22
created: '2026-11-30'
status: done
baseline_revision: '1fa61582d848ea490d6e751853fb0b727db95b71'
route: full
route_source: auto
risk: high
review: ''
review_source: ''
lenses_ran: []
review_loop_iteration: 0
context:
  - docs/guardrails.md
  - docs/spec/formats/native-artwork-source.md
  - docs/spec/formats/native-contracts.md
  - docs/adr/0022-shared-editor-authoring-contracts.md
  - docs/adr/0031-owned-art-editor-with-permissive-reuse.md
---

<frozen-after-approval reason="owner-authorized source persistence; Hash import remains outside this work">

## Intent

**Problem:** The owner-approved `.tkrart` source contract is published, but the shipped registry, native-data checker, editor document services and host persistence do not support it. Authors cannot yet persist editable layers, frames, regions and recipes as a source distinct from generated pictures.

**Approach:** Implement a real source-document path through existing native-data and editor lifecycle services, preserving authored manifests and immutable pixel payloads. Keep host text authority, edit identity, undo, conflict handling and checkpoint behavior; do not add interchange import.

## Boundaries & Constraints

**Always:** Follow `native-artwork-source.md` exactly. Preserve layer/frame order, recipe and patch order, stable local IDs, missing authored references, comments, unrelated text and opaque plugin bytes. Keep source and payload identities separate from generated output state. Refuse unsupported or over-bound data with located diagnostics; retain dirty work after failed writes. Use the existing registry, `BinaryDocument`/workspace and checkpoint-group services.

**Never:** Do not change the approved source wire, infer geometry/timing or `meta.image` matching rules, enable PNG+JSON Hash import/export, flatten the source, or create a parallel registry, text authority, history stack or recovery store. Drawing tools, recipe UI, terrain behavior and generated-output writers remain outside this source-persistence slice. Do not mark #2321 done or close #2320 without their remaining evidence.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|---|---|---|---|
| Valid source | Layered animated `.tkrart`, recipes, regions, payload references and plugin/comment residue | Open, edit one property, save and reopen without flattening or identity drift | Preserve unowned bytes |
| Missing reference | Missing source, frame, region or payload | Keep the authored reference and report a located diagnostic | Never select a neighbor or repair silently |
| Refused write | Local edit plus external conflict or host refusal | Old bytes remain authoritative; edit stays dirty and retryable | Per-file outcome; no atomicity claim |
| Recovery | A managed payload/manifest write has been checkpointed | Restore/reopen only bytes actually captured by existing checkpoint groups | Report uncovered or incomplete recovery honestly |

</frozen-after-approval>

## Code Map

- `packages/native-data/src/registry.ts`, `check.ts`, `document.ts`, `index.ts` — shared registry, stamp/plugin handling, checker dispatch and public package surface. Add artwork admission here; do not create a second scan path.
- `packages/native-data/src/clip.ts` — precedent for YAML diagnostics, retained source, plugin-safe writing and one-property edits; reuse its patterns, not its clip schema.
- `packages/native-data-cli/src/walk.ts`, `run.ts` — registry-driven file walking and checker invocation; avoid a parallel extension list.
- `packages/editor-model/src/binary-document.ts`, `workspace.ts`, `checkpoint-groups.ts` — serializable edits, save/conflict semantics, one document identity and durable multi-file recovery. Preserve these authorities.
- `packages/host-vscode/src/extension.ts`, `native-text-edit.ts`, `custom-editor.ts`; `packages/host-web/src/checkpoints.ts` — host-owned native text and checkpoint seams. A view must not own a competing text buffer.
- `packages/editor-ui/src/program-view.tsx` and `tools/editor-vscode-test/conformance/suite.ts` — shared-view and host proof patterns; existing artwork proof is not `.tkrart` evidence.
- `docs/spec/formats/native-artwork-source.md`, `docs/spec/formats/native-contracts.md`, ADR 0022 D4/D12 — normative source and persistence rules. `artwork-interchange.md` is separate and Hash import remains disabled.

## Tasks & Acceptance

**Execution:**
- [x] `packages/native-data/src/registry.ts`, `docs/spec/formats/native-contracts.md`, and registry tests — register `.tkrart` / `artwork-source` once and keep code/spec parity.
- [x] `packages/native-data/src/artwork-source.ts`, `index.ts`, and focused tests — implement contract reading, checking, safe writing and source-preserving property edits, including bounds, IDs, paths, payload references, plugin data and precise errors.
- [x] `packages/native-data/src/check.ts` and CLI tests — integrate artwork diagnostics and source/reference checks with existing project scans; keep missing references authored and visible.
- [x] `packages/editor-model` source document adapter and tests — use existing edit identity, undo/save/conflict and checkpoint groups; expose stable source/frame/region data to later tools without inventing output freshness.
- [x] Host-facing artwork source view and real-host proof — demonstrate open, one-property edit/undo, save/reopen, refusal, missing source and checkpoint recovery through the authoritative host.

**Acceptance Criteria:**
- Given the normative layered animated example and valid referenced payloads, when opened, edited, saved and reopened, then layers, frames, recipes, regions, IDs, source text and payloads remain intact.
- Given a missing reference or failed/refused write, when checked or saved, then authored data and local edits remain available and diagnostics/outcomes are truthful.
- Given source edits, when freshness is queried, then no generated output is claimed current unless its owner has matching generator, bindings, transitive input hashes and output hash.
- Given Hash interchange uncertainty, when this source path is exercised, then no Hash importer is admitted or used.

## Implementation Notes

Source-contract approval evidence is ADR 0046, the pinned owner-approved packet and merged #3681. The unresolved `file mismatch` predicate belongs to Hash interchange only; it is intentionally not an open question for this source work. #2321 remains open until all acceptance and host evidence are satisfied.

## Verification

**Commands:**
- `node --experimental-strip-types --test packages/native-data/test/artwork-source.test.ts` — source validation/edit/refusal cases pass.
- `pnpm --filter @tk-reawakened/editor-model typecheck:tests` — source adapter tests typecheck.
- `TKR_VSCODE_NATIVE_ARTWORK_SOURCE_PROOF=1 node tools/editor-vscode-test/run.mjs --extension extensions/editor --workspace docs/spec/examples/game --game Main/example.gam` — real VS Code Web proof for save/reopen, undo/redo, saved-revision source/payload checkpoint restoration, missing source and actual EACCES refusal with local edits retained.
- `TKR_VSCODE_NATIVE_ARTWORK_CHECKPOINT_REFUSAL_PROOF=1 node tools/editor-vscode-test/run.mjs --extension extensions/editor --workspace docs/spec/examples/game --game Main/example.gam` — checkpoint-write refusal preserves saved bytes and local dirty edits.
- `TKR_BROWSER_SUITE=editor-web PLAYWRIGHT_PORT=4813 pnpm exec playwright test tools/browser/tests/editor-artwork.spec.ts --grep 'browser artwork saves checkpoint|browser artwork save refuses visibly'` — two scoped Browser acceptance tests: saved-closure recovery and checkpoint-write refusal.
- Browser proof is separate from VS Code host proof; no cross-host lifecycle parity is claimed.

**Manual checks:**
- Confirm the changed source view delegates text edits and saves to the existing host authority; confirm no Hash import, new history store or output-current claim was introduced.
