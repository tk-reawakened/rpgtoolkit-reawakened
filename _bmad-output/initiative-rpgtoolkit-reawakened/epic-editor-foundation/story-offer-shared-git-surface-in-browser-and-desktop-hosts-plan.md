---
title: 'Offer a shared Git surface in browser and desktop hosts'
type: 'feature'
ticket: 15
created: '2026-12-15'
status: 'in-progress'
baseline_revision: '167e9e4d72c474d0fe8201bd9549310232dc3bce'
route: 'full'
route_source: 'auto'
risk: 'high'
review: ''
review_source: ''
lenses_ran: []
review_loop_iteration: 0
context: ['{project-root}/AGENTS.md', '{project-root}/docs/guardrails.md', '{project-root}/docs/adr/0022-shared-editor-authoring-contracts.md', '{project-root}/docs/adr/0027-git-engine.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Standalone editors cannot see or record Git changes in the game folder.

**Approach:** Offer project-bound status, read-only diff and commit history, staging, and commits through platform-services on both standalone hosts. Close the exact production licence inventory and record the owner's selection of isomorphic-git 1.45.12 before adding a production dependency.

## Boundaries & Constraints

**Always:** Work on the actual selected folder and its `.git` directory; authorize desktop IPC against the active project and validate operation, path, and payload; keep Git independent from document history. Preserve worktree content when committing. Keep G2, G6, G7, CSP and the command registry intact.

**Never:** No shell command or arbitrary Git options over IPC. No remotes, push/pull, credential handling, checkout, merge, repository creation, or hidden virtual Git store. No changes to VS Code Git. No arbitrary parent repositories, external Git directories, linked worktrees, or symlink traversal.

## I/O & Edge-Case Matrix

| Input / State | Behavior |
|---|---|
| Tracked, untracked, removed, or staged document | Show unstaged and staged changes separately; compare HEAD to index or index to disk using the appropriate absent side. |
| Text or binary | Show a text line comparison or the same read-only document previews used for editor history; never show raw binary bytes. |
| Unmerged index | Explain the conflict; preserve all worktree bytes and block mutations that would silently resolve or commit it. |
| Plain folder, session copy, inaccessible `.git`, or closed/replaced project | Show a reason, no mutation controls or fallback repository; stale authorization never reaches the current project. |
| Missing commit identity | Explain how to configure the local Git identity; never silently fabricate it. |


## Open Questions

1. **Owner decision required before the production dependency:** Should ADR 0027's conditional recommendation of `isomorphic-git@1.45.12` be accepted for this story, subject to closing its production-license-notice and selected-folder browser/desktop integration gates? The ADR is explicitly Proposed and says no production dependency or implementation follows until owner acceptance. Keeping the ADR proposed means no implementation under this plan; accepting it permits proceeding only after its exact G6 notice and host-proof conditions pass.

## Code Map

- `docs/adr/0027-git-engine.md`, `docs/findings/git-engine-g6-inventory/inventory.json`, `tools/licences/inventory-git-engine.mjs`, `THIRD_PARTY_NOTICES`: pinned candidate evidence and notice gate; do not ship fixture-only dependencies.
- `packages/platform-services/src/services.ts` and `fs.ts`: optional `scm` contract and project-bound file error model.
- `packages/host-web/src/index.ts`: `createFolderProject` holds the browser selection; `createStoredFolderProject` admits optional SCM and owns lifecycle. `filesystem.ts` maps selected-handle I/O and permissions.
- `packages/host-desktop/src/{main,ipc,preload,services,project-files}.ts`: existing trusted-renderer and active-project checks, typed bridge and confined filesystem adapter; no raw native fs bypass.
- `packages/editor-ui/src/document-history-view.tsx`: reuse read-only preview, `diffLines`, and `CommandScope`; `packages/host-web/src/workbench.ts` supplies the same project-bound preview mount for both hosts.

## Tasks & Acceptance

**Execution:**
- [ ] `THIRD_PARTY_NOTICES`, `docs/adr/0027-git-engine.md`, `docs/adr/0022-shared-editor-authoring-contracts.md` — audit the production closure, preserve complete terms and attributions, then record selection and limits with measured proof. Maintain licence and ADR evidence before production dependency changes.
- [ ] `packages/platform-services/src/{services,index,scm}.ts` and host adapter code — define `status`, `diff`, `stage`, `commit`, and read-only `log`; share the Git operation implementation, confined filesystem adapter, and error semantics. Serialize SCM mutations against a project, refuse unsupported repository layouts, reuse existing file boundary and avoid host-native path disclosure.
- [ ] `packages/host-web/src/{index,workbench}.ts`, `packages/host-desktop/src/{ipc,main,preload,services}.ts`, and `packages/editor-ui/src/document-history-view.tsx` — wire the selected folders and a shared SCM surface with registry-backed controls; keep projectless readers functional.
- [ ] `tools/browser/tests/editor-scm.spec.ts`, `tools/desktop/editor-scm.spec.ts`, and scoped SCM tests — cover the matrix and real selected directories; verify results with stock Git or independent on-disk assertions.

**Acceptance Criteria:**
- Given a real Git-backed project in either standalone host, when a creator previews, stages, and commits a modification, then the preview is read-only, only staged content reaches the commit, and the read-only log reports that commit.
- Given a project without usable SCM, when its history view opens, then Git controls are absent with a reason and editor history still works.
- Given the shipped bundles, when licence evidence is checked, then all added runtime components and bundled third-party files have eligible terms, full notices, and identifiable exact sources.

## Implementation Notes
Owner selection received in session: proceed with isomorphic-git 1.45.12; selection is authoritative, subject to the listed G6 notice and selected-folder proofs.

## Plan Change Log

## Review Triage Log

- Owner triage: the theoretical race in which an external application retargets a POSIX symlink between stage preflight and `git.add` was not reproduced. Track as P3 follow-up, not a merge gate; promote only if reproduced.

## Verification

- `node tools/licences/inventory-git-engine.mjs --check` and `pnpm licence` — eligible exact release evidence and full production tree; compare notice entries, licence texts, and bundle paths independently.
- `pnpm exec tsc -b packages/host-web packages/host-desktop` and focused SCM tests — compile and pass the matrix, including path and stale-project refusals.
- Browser and desktop SCM Playwright specs — use disposable selected Git folders. Verify staged-only recorded content, unchanged worktree bytes, binary read-only preview, log, and plain-folder degradation. Record a representative project measurement without treating timing as a correctness assertion.
