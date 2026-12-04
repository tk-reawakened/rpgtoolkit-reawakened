---
title: "Route Monaco sanitizer imports to DOMPurify 3.5.0"
type: bugfix
ticket: 76
tracker_id: "#4165"
created: 2026-12-04
status: done
baseline_revision: 04d681265b5463148ca83dd2d691d22dcef31854
route: oneshot
route_source: auto
risk: medium
review: quick
review_source: pinned
lenses_ran: [quick]
review_loop_iteration: 1
context: []
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Monaco 0.57.0's sanitizer imports its vendored DOMPurify 3.4.15 by relative path, bypassing the workspace override to 3.5.0. The browser editor bundles that sanitizer; the VS Code production editor webview does not currently bundle Monaco or a DOMPurify sanitizer.

**Approach:** Apply a narrow pnpm package patch changing Monaco's sanitizer import to its declared `dompurify` dependency. Regenerate the lockfile, correct the bundled-source notice, and prove from production esbuild metafiles that the browser editor uses resolved DOMPurify 3.5.0 while the production VS Code editor webview does not ship Monaco's vendored sanitizer. Do not add Monaco to VS Code bundles or alter sanitizer policy, CSP, host fallback, the security audit, or #2322 runtime/UI behavior.

</frozen-after-approval>

## Implementation Notes

Keep the patch to the single import in Monaco 0.57.0 `esm/vs/base/browser/domSanitize.js`. Preserve the existing exact-version override for its dependency and use pnpm's `patchedDependencies` lock identity. Capture patch and lock identities in the implementation report. Notices must distinguish Monaco's still-present but no-longer-imported vendor copy from the patched runtime dependency and describe the changed import.

Use production editor build entries, not a synthetic import: browser `editor-web.js` from `tools/browser/bundles.mjs`, plus every VS Code editor/extension webview bundle defined by `packages/host-vscode/build.mjs`. Record each esbuild metafile's sanitizer inputs and bundle hash. Run the browser artifact assertions with the old relative import restored by a temporary esbuild load override and show failure, then show the patched artifact passes. Verified VS Code production bundles currently contain neither Monaco nor DOMPurify; do not add either merely to make the sanitizer appear there. Run applicable existing Monaco interaction tests; no dedicated sanitizer test was found. Do not add tautological version-pinning or content-echo tests. No claim of application exploitability without demonstrated evidence.

## Plan Change Log

## Review Triage Log

Pass 1 (`Sanitizer4165Review`, `openai-codex/gpt-6.2-sol:high`): approved frozen patch SHA-256 `02132b141523b2ae94c7d2cf5b8def121fcf182ef8904bec081a4614c4abdfc0`, with no merge-blocking findings. The reviewer checked the import/API compatibility, lock identity, production positive and negative metafiles, eight VS Code entries, complete licence text and ticket mapping. The reviewer also approved the later documentation-only attribution, link and #4110 closure corrections. Main reran the production artifact probe, its failing original-import control, and the editor-ui static build successfully.

## Verification

- Frozen `pnpm install --frozen-lockfile --ignore-scripts`: passed without lockfile mutation. Lockfile patch hash is `13797188fc232bbd1782f84f1b36aad757375890541f582031d3124ae7c783ba`; patch SHA-256 is the same.
- `pnpm audit --prod`: passed with no known vulnerabilities.
- `pnpm licence` and `pnpm provenance`: passed with zero violations.
- `pnpm exec tsc -b packages/editor-ui`: passed.
- Production browser editor `editor-web.js` built with `editorBundles()`; metafile includes the resolved `dompurify@3.5.0/.../purify.es.mjs` and Monaco `domSanitize.js`, and excludes Monaco's vendored DOMPurify source. Output JS SHA-256: `709efac41f6cd2e797f80e4e69edca1733a2dce337e13ae71bb245bd140c5894`.
- Built all 8 production VS Code editor/extension webview bundles from their entries and options in `packages/host-vscode/build.mjs`; their metafiles have no Monaco or DOMPurify sanitizer inputs. Output JS SHA-256s: extension.browser.js `c5d6382415958dd37430ed91762a7420f7f86c516c4074f7936b5ae544aaf7f6`, webview.js `431bde9abf23cb97c758e05db5c4c6340199462a530969bc7a8901cde991944e`, terrain-scene.js `5ab59407e01e5dc3879425c8dd2e44c59cb6898ac703dc0ebdbe841cf894bb3d`, creator-tests-webview.js `7522321ecf6042f9e32240e8437f57902c73ad103e09e15cd2d96da0b788dc01`, first-board-tutorial.js `b64268bb1e13d40e9f29ff3209716f4cf04bcec419bf1d9ec99642d8c5f49c63`, visual-events.js `73c9b3a6000ea192b44ea6885571585335ba71ae9f29754e9e6658fd784e8208`, visual-events-webview.js `7b5ee6e135f95b170d4ed9d44ee3a2df786a06fdc840bc0ef8f309bd8b9ee41e`, visual-fixtures-webview.js `b999bb1aff3c382a1381698efc88d0305d9c5104fca124fefc22cdf2075dc87e`.
- Negative browser artifact control restored the old relative import through a temporary esbuild load override; the check rejected the artifact because it had no resolved DOMPurify 3.5.0 input and included the vendored sanitizer. The patched browser artifact passed.
- Existing Monaco strict-CSP/browser interaction proof passed: `TKR_BROWSER_SUITE=editor-web PLAYWRIGHT_PORT=4198 pnpm exec playwright test tools/browser/tests/editor-program.spec.ts -g 'a program edits and saves in Monaco'` (1 passed, 8.1 s). No dedicated sanitizer interaction test was found.
- `tkr-issue-preflight` `--check-stock` and `--validate-store` passed; issue #4165 maps uniquely to ticket 76 and its plan.
- PR [#4198](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4198) merged at `d528d1e18d4c47aaec701c9e95b98bb9268944b6` on 2026-12-04 after independent approval of head `ccdded59904a80accc04bdb6c992ebd1b9c40d68` and the unchanged protected aggregate gate passed ([run 47293185327](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/47293185327/job/144911676221)). Issue #4165 is closed. The clean merged `/tmp/tkr-4165-monaco-sanitizer` worktree was removed; its branch and proof artifacts were retained.
