---
id: 108
type: bug
title: "The curation stylesheet is missing from shipped hosts"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4467"
tracker_status: done
status: done
hitl: false
risk: medium
---

# The curation stylesheet is missing from shipped hosts

## Description

Real browser screenshots show an unstyled curator with inline controls and stacked sets. The packaged VS Code server reports GET /static/devextensions/dist/tileset-curation.css 404: the imported stylesheet was omitted from explicit browser and extension asset delivery lists.

## Acceptance Criteria

Ship the stylesheet through every existing host asset/copy/precache path. Both real hosts must load the curator grid, show usable side-by-side/stacked content appropriate to available width, preserve visible keyboard focus and avoid whole-panel horizontal clipping. Inspect actual screenshots against the Connected Editor reference.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4467
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); part of #1730's implementation.
- Evidence: packages/host-vscode/build.mjs; extensions/editor/build.mjs; tools/browser/bundles.mjs and build.mjs; packaged proof bg_1038; real wide/compact curation screenshots.

## Verification

Already wired on `origin/main` by PR #4473 (merge `d543fb529c9861f6ba32784da50038bdc9e0f6b7`); this change adds the assertion that keeps it wired.

- Browser editor statics: `tools/browser/bundles.mjs:65` lists `packages/editor-ui/src/tileset-curation.css` for `copyEditorStatics`.
- Browser service-worker shell: `tools/browser/build.mjs:62` lists `./dist/tileset-curation.css` in `editorShell`.
- VS Code extension: `packages/host-vscode/build.mjs:42` copies `../editor-ui/src/tileset-curation.css`.
- Packaged editor: `extensions/editor/build.mjs:14` copies `tileset-curation.css` from the VS Code dist.
- Covering test: `tools/editor-ui-toolchain/test/shipped-assets.test.mjs` (5 tests) fails when any of the four lists drops the entry, and asserts `packages/editor-ui/src/tileset-curation.css` exists and is non-empty. `node --test tools/editor-ui-toolchain/test/shipped-assets.test.mjs` -> 5 pass, 0 fail (127.5 ms).
- Negative control: removing the `packages/host-vscode/build.mjs:42` copy line fails "VS Code extension ships the curation stylesheet" (1.4 ms); restoring it passes.
- Gates: `pnpm typecheck` 7.9 s; `pnpm lint` 16.1 s; `node --test tools/editor-ui-toolchain/test/*.test.mjs` 33 pass (1.49 s); `node --test tools/build-outputs.test.mjs` 3 pass (0.25 s).

## Merge record

Fixed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); the shipped-host assertion is in follow-up test PR #4914 and issue #4467 closed as completed on 2026-12-09. No product code change in the follow-up.
