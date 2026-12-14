---
title: 'Write the editor reference and in-editor help for the creator loop'
type: 'feature'
ticket: 43
created: '2026-12-14'
status: 'draft'
baseline_revision: '5d21c3213feff4c43be24f12320aa2705e58ae05'
route: 'full'
route_source: 'auto'
risk: 'medium'
review: ''
review_source: ''
lenses_ran: []
review_loop_iteration: 0
context: []
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Creators have isolated help topics and a tutorial, but no complete in-editor reference they can use to finish each step from project creation to packaging.

**Approach:** Give each shipped creator-loop tool a plain-language topic under the shared Help menu. Bundle the same `docs/help` Markdown that the website can publish unchanged. Reuse the saving topic instead of writing a second one. Clearly name unavailable tools or host differences.

## Boundaries & Constraints

**Always:** Use delivered labels, commands, and behavior; start with what a creator can do, then explain when files change and the exact relevant coordinates, units, ticks, ordering, or script waits. Link to normative `docs/spec` anchors. Keep the articles useful offline. List host gaps against the current build, not planned features. Keep new actions in the existing command registry and preserve keyboard/focus behavior.

**Never:** Read legacy source, implement missing authoring tools, modify project formats or runtime behavior, widen Electron navigation or popup permissions, depend on VS Code for acceptance, change website files, or write the first-game guide (#4799).

## I/O & Edge-Case Matrix

| Scenario | Expected result |
|---|---|
| A creator looks for a tool’s help in the workbench | A named Help command opens the matching article; closing returns focus. |
| A browser creator has not made their first project | New-project help is reachable on the welcome surface, without first opening a project. |
| A tool or operation is not available on that host | Its reference identifies the gap; it does not give fictional commands. |
| A creator follows a normative link | The browser opens the verified repository target; desktop hands the same approved target to the system browser and never opens its own popup. |

</frozen-after-approval>

## Code Map

- `packages/editor-ui/src/command-palette.tsx`: existing `help.saving` and other `HelpDocument` commands; browser and desktop share this registry through `packages/host-web/src/workbench.ts`. Keep named Help actions rather than changing field-specific F1 behavior.
- `tools/editor-ui-toolchain/generate-help-content.mjs`: reads Markdown into `packages/editor-ui/src/help-content.generated.ts`. New topics can carry titles from their first headings so website and editor agree.
- `tools/browser/editor-web/{index.html,main.tsx}`: existing welcome Help group and registered `pageCommands`. Add an entry for project creation using the same shared document renderer and bundled text.
- `packages/host-desktop/app/renderer.ts`: opens existing projects; native New Project is not registered. `packages/host-desktop/src/{about-ipc,security,main,ipc,preload}.ts` contains the trusted external-link handoff and fixed About allowlist; desktop rejects renderer popups. Preserve that policy, and use a narrowly validated docs-link route for shared help links rather than calling `window.open`.
- `tools/browser/tests/editor-{author-to-export,board-journey,board-linked-definitions,connected-authoring,item-reference-create,enemy-authoring}.spec.ts`: real action names and shipped outcomes. `tools/desktop/editor-tracer.spec.ts` uses the real desktop workbench and `launchEditor`.

## Tasks & Acceptance

- [ ] `tools/browser/tests/editor-creator-loop-help.spec.ts`, `tools/desktop/editor-tracer.spec.ts`: add narrow real-UI proofs for topic selection, readable task instructions, spec links, modal dismissal, and focus. Prove the browser case sees project creation help before any project opens. Use a project fixture for desktop and don't open a real external browser during the automated test.
- [ ] `docs/help/{new-project,board-painting,characters-and-npcs,items,events-and-dialogue,visible-enemy-battles,play,export,saving}.md`: write or update task references from current production UI and authoritative specs. Use absolute approved repository spec URLs so the Markdown is portable. Keep browser-only project creation and any other unavailable action clearly marked. Keep input validation and save/run/export boundaries explicit.
- [ ] `tools/editor-ui-toolchain/generate-help-content.mjs`, `packages/editor-ui/src/{help-content.generated,command-palette,index,mount}.*`, `tools/browser/editor-web/{index.html,main.tsx}`: generate the topic data, bind existing Help menu and palette, and use the shared modal from the browser welcome Help group. Reuse saving, dialog focus, and label handling.
- [ ] `packages/host-desktop/app/renderer.ts`, `packages/host-desktop/src/{about-ipc,security,main,ipc,preload}.ts`, and adjacent host security/IPC tests: reuse the trusted external link boundary, explicitly allow only this repository’s canonical `blob/main/docs/spec/...md` references and the existing fixed About links, and return existing host errors. Keep Electron popup and in-window navigation denial unchanged.

**Acceptance Criteria:**
- Given the current browser or desktop workbench, when a creator chooses any shipped tool’s named Help entry, then the correct article opens; scope gaps are stated, and every documented command and link resolves.
- Given only the article and a disposable current-build project, when an independent reader attempts each main task, then they complete it on the applicable host; file or fix every mismatch. Verify the exported package runs apart from the workspace. Maintain the separate browser and desktop evidence.
- Given a changed Markdown article, when the bundle freshness check runs on the old generated output, then it rejects that artifact; after regeneration it passes without modifying checks or unrelated generated files.

## Implementation Notes

## Plan Change Log

## Review Triage Log

## Verification

- `pnpm help-content:generate` followed by `node tools/editor-ui-toolchain/generate-help-content.mjs --check`; check normative link paths and anchors against the pinned repo.
- `pnpm browser:test --project editor-web tools/browser/tests/editor-creator-loop-help.spec.ts` and `pnpm editor:tracer --grep 'creator-loop help'` (build the Electron editor first using `pnpm editor:build`; use a scoped run, not the whole desktop suite). Show the new topic test fails without the binding. Use `node --test packages/host-desktop/test/{about-ipc,security}.test.ts` for the desktop boundary.
- Independent reviewer performs the article-only walkthrough and records the host, visible actions, mismatches, and exact reviewed revision before merge.
