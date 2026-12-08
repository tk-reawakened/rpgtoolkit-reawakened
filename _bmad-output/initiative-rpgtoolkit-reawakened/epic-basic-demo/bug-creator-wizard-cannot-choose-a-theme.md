---
type: bug
title: "Creator wizard offers no theme or subset choice"
ticket: bug-creator-wizard-cannot-choose-a-theme
tracker_id: "#4672"
remote: https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4672
status: in-review
---

# Creator wizard offers no theme or subset choice

The shipped wizard exposes only `basic-demo-opening` and built-in starter items; the bundled catalog has no theme pack, so a creator cannot choose the props theme or inspect its curated icon/effect subset. The 33.2 installer supports `selection`, but only tests inject a theme starter.

## Evidence

- `packages/editor-model/src/new-project.ts` STARTER_DEFINITIONS: no theme entry.
- `packages/editor-model/test/content-pack.test.ts`: theme install/export proof builds its catalog locally.
- Independent review of `aeff5e2c`: no shipped UI path reaches `planContentInstall` with a theme.

## Acceptance

Expose the released theme in the creator wizard, show its curated selection (files, counts, provenance), let the creator choose it, and install exactly that subset plus notices through the shared installer. The created project must export with the selected paths and bytes only. 33.11 owns the creator catalog/UI; 33.2 owns the installer.
