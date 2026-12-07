---
type: plan
title: "Deferred content payloads"
ticket: 108
status: in-progress
---

# Deferred content payloads

## Boundary

Docs first (G7): the requirements are already normative in `docs/design/basic-demo/release-manifest.md#large-payloads-and-deferred-delivery`; this plan implements them and changes nothing about pack authoring, provenance or the installer's protections.

- `tools/content/generate.mjs` stops embedding any pack file at or above 2 MiB and emits a deferred index (`pack`, `path`, `bytes`, `sha256`, `asset`) beside the manifests. Existing packs have no file above 513 KB, so only the title MP4 is affected.
- `editor-model`: `ContentPack` gains `deferred` and `readDeferred`; `InstallFile` carries `deferred`; `verifyContentInstall` awaits the deferred reader and keeps the exact size/SHA-256 refusal; `previewContentContribution` refuses deferred files so no unverified path appears.
- `bundled-content.ts` builds deferred packs against an injected reader and exports `createBundledCatalog(readDeferred)` plus the deferred index. `BUNDLED_CATALOG` keeps working for embedded packs.
- Hosts supply the reader and ship the payload: the browser editor copies deferred pack files into `editor-web/dist/content/<packId>/<path>`, lists them in the precached shell and fetches them on install; the VS Code extension copies them into `dist/content/` like its existing `player-assets` and reads them with `vscode.workspace.fs.readFile`.
- The title pack returns to `content/basic-demo/title`; `RELEASE` rises to `basic-demo-0.2.0` because the released set changed.

## Out of scope

Wizard/Demo startup wiring (`startupPrg = title.prg`) stays with the integration lane, as story 33.7 records. The pack is released and installable through the catalog; the Demo starter still does not select it.

## Verification

- Focused tests: generator defers only the large file and the module stays small; plan marks the file deferred; verification refuses a missing, short or wrong-hash payload and accepts exact bytes; preview refuses a deferred file.
- Host proofs: a real-disk install through the host payload reader writes the exact MP4/MIDI/poster/program bytes; the browser build contains the payload under `dist/content/` and the service worker precaches it.
- Startup budget: `bundled-content.generated.ts` stays within the pre-release size (about 10.6 MB) and `editor-web.js` does not grow by the media size.
- Independent review of the diff before integration; no release claim until all of it passes.
