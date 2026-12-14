---
title: 'Use bounded fixture construction in package and binary-limit proofs'
type: 'refactor'
ticket: '32'
created: '2026-12-14'
status: 'in-progress'
baseline_revision: '5c657058c29e52a0a71692a7bbffeadfa2fcb48c'
route: 'oneshot'
route_source: 'auto'
risk: 'low'
review: ''
review_source: ''
lenses_ran: []
review_loop_iteration: 0
context: []
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Five package, binary-limit, and tileset boundary proofs spend excess time and memory constructing or materializing large fixtures, leaving temporary duration exceptions despite their consumer-facing boundary assertions being essential.

**Approach:** Reduce only redundant fixture work across the five tests tracked by #5138. Keep the configured limits, exact-boundary inputs, malformed-input/refusal outcomes, and caller-visible assertions unchanged; remeasure the affected CI duration rows.

</frozen-after-approval>

## Implementation Notes

One-shot is appropriate because this is a low-risk, test-only fixture optimization bounded to the five files named by #5138; it does not change production behavior or boundary values.

Implementation replaces the 200 MiB zero-array materialization with a streaming DEFLATE fixture and 1 KiB CRC prefix; the shared `tpkFailure` helper already exercises `loadPackage`, so the duplicate second load is removed. The exact-maximum board proof retains `readAndConvert` and the converted-dimension assertions; it only reuses one run descriptor for its 128 identical maximum runs to avoid redundant descriptor objects. The tileset rows are emitted directly as strings instead of temporary object graphs plus `JSON.stringify`, and staged-read test bytes are generated once and reused. The writer L1 proof already shares one 64 MiB payload across its entries, so it remains unchanged. The L17 duration exception now uses the stable `file#unique-test-title` locator rather than a stale source line; its 20,300 ms budget and historical CI observation are unchanged pending current shard evidence. The focused duration/exception tests pass after that locator change.

Baseline on the CI-pinned Node 24.21.0, serial targeted run (local, not a CI shard): board 317.28 ms; writer 2,619.73 ms; L17 1,720.28 ms; tileset 930.22 ms; staged source 124.49 ms; process real time 8.27 s. These local measurements are not evidence for updating the CI exception ledger.

After the change, the same local targeted command passed all five proofs: board 327.07 ms; writer 2,501.92 ms; L17 2,019.05 ms; tileset 880.17 ms; staged source 122.03 ms; process real time 8.47 s. These are local observations only; CI per-test shard timings remain required for the issue's duration acceptance and any ledger decision.

## Plan Change Log

## Review Triage Log

## Verification

**Commands:**
- Run the five named tests in `packages/core/test/format-package.test.ts`, `packages/core/test/format-package-writer.test.ts`, `packages/core/test/format-board-pre-vector.test.ts`, `packages/native-data/test/tileset-edit.test.ts`, and `packages/runner-web/test/package-source.test.ts` serially under the CI-pinned Node 24.21.0 -- expected: all exact-limit, malformed-input, and staged-read assertions still pass; record per-test durations.
- Remeasure the five #5138 rows using the affected CI unit-shard run -- expected: update `tools/guardrails/exceptions.json` only with observed timings and the existing temporary-budget policy; remove a row only when the required CI evidence shows it no longer exceeds the rule threshold.
