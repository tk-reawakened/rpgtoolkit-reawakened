---
title: 'Visual events Open in editor proof'
type: 'bugfix'
ticket: '77'
created: '2026-12-14'
status: 'in-progress'
baseline_revision: '10c7c709cc174f4e9d3b1d28041e5324e3668b84'
route: 'oneshot'
route_source: 'auto'
risk: 'medium'
review: 'thorough'
review_source: 'pinned'
lenses_ran: []
review_loop_iteration: 0
context: []
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The VS Code browser proof for Visual events “Open in editor” has repeatedly failed to observe the target cursor on Linux, but its current status-bar-only assertion cannot distinguish failed native navigation from a faulty UI observation. The proof also does not establish that navigation preserves clean/dirty document state, revision, bytes, or existing undo/redo history.

**Approach:** Add a test-only VS Code probe for the active native editor URI, selection, version, and dirty state, and use it alongside—not instead of—the existing user-path and visible-cursor assertions. Extend the browser proof to cover a clean document with Redo available and an already-dirty document, proving each navigation preserves document state and history. If the probe exposes a product navigation defect, fix that host behavior; if native state is correct but the existing observation fails, correct the proof observation without weakening the visible-cursor requirement.

</frozen-after-approval>

## Verification

**Commands:**
- `pnpm --dir tools/editor-vscode-test typecheck:tests` — passed.
- `TKR_VSCODE_VISUAL_EVENTS_PROOF=1 pnpm --dir tools/editor-vscode-test proof -- --extension extensions/editor --workspace docs/spec/examples/game --game Main/example.gam` — passed in the VS Code Web host; bootstrap 16/16, then active URI/selection, visible cursor, backing bytes, version, dirty state, clean/dirty document state and functional Undo/Redo preservation.


## Implementation Notes

This is a oneshot because the bounded change is limited to the existing VS Code browser proof and its test-only probe (estimated at under 100 LOC); no separate I/O matrix or design document is needed.

Implementation uses a test-only command to capture the active TextDocument URI, selection, version and dirty state through the proof filesystem. The browser flow starts with a clean document and an available Redo, opens the opaque block and proves Redo still applies, then proves repeated navigation in an already-dirty document leaves version/dirty state and backing bytes unchanged.

Verification required building the VS Code extension/host and RPGCode web extension. The general workspace `pnpm build` still reports pre-existing unresolved workspace build outputs in `packages/runner-web` (`@tk-reawakened/synth`, `@tk-reawakened/render-webgl2`) and `packages/native-data-rename` (`@tk-reawakened/native-data-cli`); after the focused extension builds, the changed package typecheck and targeted browser proof pass.
