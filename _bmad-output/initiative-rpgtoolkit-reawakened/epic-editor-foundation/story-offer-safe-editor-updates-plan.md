---
title: "Offer safe, user-controlled updates for the standalone editor"
type: feature
ticket: 35
created: 2026-12-13
status: in-progress
baseline_revision: 8fbc17f5c521b21a4d2a1ffb72a797d8251e1922
route: full
route_source: auto
risk: high
review: thorough
review_source: auto
review_loop_iteration: 0
context:
  - "{project-root}/docs/guardrails.md"
---

<frozen-after-approval reason="owner approved implementation of Epic 11.35">

## Intent

**Problem:** The standalone editor's cache key is derived from shell assets but not the worker source, so worker-only changes can reuse and overwrite an older cache. Updated workers also wait without a visible, safe way for an editor user to apply them.

**Approach:** Include the worker template in the editor shell fingerprint. Show a persistent, accessible update notice only when an updated worker is waiting. Offer an explicit update command/button that refuses dirty or draft-held documents, waits for serialized commits, and asks the waiting worker to verify that this is the only top-level editor client before `skipWaiting`. Do not call `clients.claim`; reload only the requesting page after its worker activates. Preserve prior editor caches while other editor clients may still use them, and leave player caches and project data outside this lifecycle.

## Boundaries & Constraints

**Always:** Keep the editor worker scoped to `/tools/browser/editor-web/`; isolate editor cache versions; keep user project files out of the cache; retain the existing `beforeunload` dirty/draft contract; make update activation a user action; keep the player worker and host behavior unchanged.

**Never:** Activate on install or merely because a page loaded; use `clients.claim`; reload or take control of other tabs; delete an older editor cache while another editor window may still use it; delete player caches; reload a dirty editor.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected behavior |
|---|---|---|
| First install | No active editor worker | Install normally; do not present an update or force a reload. |
| Update available | Existing page and a new worker waiting | Keep the existing controller and shell; present a persistent, accessible update action. |
| Unsaved work | Dirty document or unapplied form draft | Explain that work must be saved/discarded; do not activate or reload. |
| Multiple editor windows | More than one editor window client in the scope | Refuse activation and ask the user to close other editor windows; leave all clients and old cache intact. |
| Explicit clean update | One editor client, no dirty/draft work, waiting worker present | User action requests activation; after activation, a second explicit action reloads only the requester after another dirty/draft check. |
| Cache retirement | Old and new editor clients may coexist | Keep old shell caches until no other editor window can be using them; never touch player caches. |
| Worker-only release | Shell assets unchanged but worker source changed | Build emits a new editor cache version. |

## Code Map

- `tools/browser/build.mjs` — constructs the content-derived editor cache version; include the worker template as an input without hashing its self-referential injected version.
- `tools/browser/editor-web/worker.js` — editor-only cache, update-message protocol, safe activation gate, and cache cleanup; no `skipWaiting` except after an explicit safe request, and no `clients.claim`.
- `tools/browser/editor-web/page.ts`, `main.tsx`, and `index.html` — worker registration, command-registry action, persistent update notice, and the existing dirty/draft check.
- `packages/editor-ui/src/tileset-browser.css` — browser statusbar/update notice styling using existing semantic tokens.
- `tools/browser/tests/editor-update.spec.ts` — real editor UI tests for dirty-work refusal, multi-client refusal, explicit activation, and old/new cache behavior.
- `tools/browser/serve.mjs` — serves the editor worker at its existing scoped path; should not need broader root/header changes.

## Tasks & Acceptance

**Execution:**
- [ ] `tools/browser/build.mjs` and `worker.js` — version worker-only changes and preserve old caches until no other editor windows can use them.
- [ ] `page.ts`, `main.tsx`, `index.html`, and browser status styles — expose a persistent accessible update notice and a registered, user-controlled update command; block dirty/draft state and wait for outstanding serialized commits.
- [ ] `editor-update.spec.ts` — exercise real waiting-worker discovery, dirty-work and multi-client refusal, explicit single-client activation, targeted reload, cache isolation, and cache retirement.
- [ ] Run focused browser tests and browser type/build checks; perform independent review and exact-head required CI before merge.

**Acceptance Criteria:**
- Given an installed editor with a newer worker, when the browser reports it waiting, then the current version remains usable and a screen-reader-visible update action is available without auto-reload.
- Given dirty or draft-held work, when the user requests an update, then the editor explains why and retains that work without activating or reloading.
- Given another editor window in scope, when the user requests an update, then activation is refused until the other window is closed; the other window is not claimed, reloaded, or deprived of its cache.
- Given one clean editor window, when the user explicitly requests activation, then the waiting worker activates without `clients.claim` and the page stays open; after a second explicit reload request, only the requesting page reloads and uses the new shell cache.
- Given a worker-only source change, when the browser bundle is built, then the new worker uses a distinct versioned cache; cleanup does not remove player caches or project files.

## Verification

Use a focused editor browser lane, not the aggregate browser suite:

`TKR_BROWSER_SUITE=editor-web pnpm exec playwright test --config playwright.config.ts tools/browser/tests/editor-update.spec.ts --workers=1`

The Playwright config builds the browser shell and serves it for this lane. Also run the focused TypeScript/build checks required by the changed files, then inspect the exact PR head and required CI. Verify the dirty-work path through the actual editor UI and verify the old/new worker states through the real editor-scope service worker and cache storage.
