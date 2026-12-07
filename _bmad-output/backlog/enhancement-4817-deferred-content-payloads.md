---
id: 108
type: enhancement
title: "Deferred content payloads so released packs do not inflate editor startup"
parent: none
covers: []
after: []
assignee: ""
refined: true
hitl: false
risk: high
severity: P1
tracker_id: "#4817"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4817"
---

# Deferred content payloads so released packs do not inflate editor startup

## Description

The release catalog embeds every pack file as a base64 literal in `packages/editor-model/src/bundled-content.generated.ts`, which every editor host imports at startup. Releasing the BASIC DEMO! title pack (story 33.7, #4385) with its 44 MB MP4 grew that module from 10.6 MB to 70.9 MB and the built `editor-web.js` from about 25 MB to about 86 MB, for a pack no wizard item offered. The pack was returned to `content-draft/` pending a delivery path.

Implement the requirements fixed in [release-manifest.md](../../docs/design/basic-demo/release-manifest.md#large-payloads-and-deferred-delivery): the catalog and embedded module carry manifests, hashes and dependency data; large file bytes are fetched or read from a host asset only when a selection needs them; the existing verified install path (`planContentInstall` + `verifyContentInstall`) stays the only install path; exact size and SHA-256 are checked before the first write; every host ships the payload for offline use; no runtime `import()`; one generated payload index maps project-relative path to asset, size and hash.

## Reproduction

1. Move `content-draft/basic-demo-title` to `content/basic-demo/title` and run `node tools/content/generate.mjs`.
2. Observe `bundled-content.generated.ts` grow from 10.6 MB to 70.9 MB.
3. Build the browser editor (`node tools/browser/build.mjs`) and observe `editor-web.js` grow from about 25 MB to about 86 MB.

Expected: the generated module carries the title manifest and a deferred index only; the MP4 is not in startup JS; installing the pack through a host payload source writes the exact supplied bytes after hash verification.

## Plan

See [enhancement-4817-deferred-content-payloads-plan.md](enhancement-4817-deferred-content-payloads-plan.md).
