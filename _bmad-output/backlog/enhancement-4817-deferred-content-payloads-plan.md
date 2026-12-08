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

## Review findings (rebaselined)

DeferredReview found four defects at `60167ee`; all are fixed at `ab4ac329d`/`0a85bf96b2` and re-checked at the current tip. Each has a tracked issue.

| Finding | Issue | Fix | Test that proves it |
|---|---|---|---|
| Browser dev offered the title without copying the payload | #4825 | `tools/browser/dev.mjs` calls `copyDeferredPayloads(root)` like the release build | Release build copies `dist/content/basic-demo-title/Media/movies/basic-demo-classic.mp4` and precaches it (manual artifact check) |
| `planNewProject` threw for a deferred starter | #4826 | Unverified contribution carries embedded files only and names the rest in `StarterContribution.deferred`; `NewProjectPlan.deferred` exposes them | `packages/editor-model/test/new-project.test.ts` — "a host payload lets the Demo carry the title, verified before anything is written" |
| A theme depending on a deferred pack was offered without a reader | #4828 | `InstallFile.readDeferredAvailable` from actual suppliers; `packStarter` refuses any planned deferred file without a reader | `packages/editor-model/test/content-pack.test.ts` — "an item whose dependency has a deferred file is unavailable without a payload reader" |
| Payload copy followed symlinked destinations | #4827 | `copyPayloads` checks the build root and every component with `lstat` before and after creating folders | `tools/content/test/payload-index.test.mjs` — "a symlinked destination component is refused instead of followed" and "a symlinked build root is refused instead of followed" |

Also re-verified after the follow-up review: host-web `webStarterDefinitions` verify/contribute with the real MP4 (`packages/host-web/test/content-payloads.test.ts`) and the real-payload install through `startersWithTitle` (`tools/editor-vscode-test/test/starter-title.test.ts`).

### Second re-review (DeferredReview at 0ab7a33b7d)

Prior four findings confirmed fixed; three new P3s were reproduced and are now fixed as defects:

| Finding | Issue | Fix | Test that proves it |
|---|---|---|---|
| Payload copy wrote through an existing hard-linked target (and a check/copy TOCTOU window) | #4830 | Copy to a fresh temp with `COPYFILE_EXCL`, hash it, then `renameSync` into place; parent checks remain, concurrent-parent swap documented as out of scope | `tools/content/test/payload-index.test.mjs` — "an existing hard link at the target is replaced, not written through" |
| `createNewProject` accepted an unverified deferred contribution and omitted its files | #4831 | Refuse a non-empty `plan.deferred` after verification; nothing is written | `packages/editor-model/test/new-project.test.ts` — "a deferred contribution that was never verified is refused and cannot hide a path conflict" |
| `planNewProject` path checks ignored deferred paths | #4832 | Duplicate, folder-spelling, reserved-folder and main-file checks run over files plus deferred paths | same test — reserved-folder and main-file conflicts |

### Third re-review (DeferredReview at 080c358f9)

All prior fixes confirmed. One remaining P3 plus one hygiene note:

| Finding | Issue | Fix | Test that proves it |
|---|---|---|---|
| Deferred-vs-deferred duplicates were hidden by dedupe before the conflict check | #4834 | Conflict checks use the raw deferred list; the `Set` only shapes the returned `plan.deferred` | `packages/editor-model/test/new-project.test.ts` — two items deferring `Prg/later.prg` are refused |
| A killed build could leave `target.tkr-temp-*` that a later build kept | #4835 | Each copy clears stale temps for its target family before writing | `tools/content/test/payload-index.test.mjs` — hard-link test pre-seeds a stale temp and asserts it is gone |

### Fourth re-review (DeferredReview at e3b14050b7)

Prior fixes confirmed. One non-blocking P3 edge:

| Finding | Issue | Fix | Test that proves it |
|---|---|---|---|
| Orphan payload temps for targets removed from the index were never cleaned; host builds kept old payloads | #4838 | `copyPayloads` sweeps `*.tkr-temp-*` under the destination before copying; browser and extension builds clear `dist/content` before copying | `tools/content/test/payload-index.test.mjs` — hard-link test pre-seeds a current-target temp and an orphan temp, asserts neither remains |

### Fifth re-review (DeferredReview at ec4b760bf8)

| Finding | Issue | Fix | Test that proves it |
|---|---|---|---|
| The orphan-temp sweep followed symlinked directories and could delete temps outside the destination | #4839 | Destination must be a plain directory below a plain build root before any deletion; the manual walk never descends through a symlink and only unlinks a temporary link itself | `tools/content/test/payload-index.test.mjs` — "the temp sweep never deletes through a symlinked directory or destination" |

### Sixth re-review (DeferredReview at 322f57fa6f)

| Finding | Issue | Fix | Test that proves it |
|---|---|---|---|
| The plain-directory guard treated a legitimate child starting with `..` as outside the build root | #4840 | Containment compares path segments (`rel === ".."` or `rel.startsWith(".." + sep)`), like `generate.mjs` | `tools/content/test/payload-index.test.mjs` — "a child directory whose name starts with dots is not mistaken for a parent" |

### Seventh re-review (DeferredReview at db87f55681)

| Finding | Issue | Fix | Test that proves it |
|---|---|---|---|
| A non-normalized destination could be guarded lexically but swept literally, deleting temps outside | #4841 | `copyPayloads` requires `buildRoot` and `destination` to satisfy `resolve(x) === x` before any check, sweep or copy | `tools/content/test/payload-index.test.mjs` — "a non-normalized destination is refused before the sweep can resolve it elsewhere" |

### Merge re-review (TitleReview at b42796954)

| Finding | Issue | Fix | Test that proves it |
|---|---|---|---|
| Host builds cleared `dist/content` before the payload build-root guard | #4846 | Clear moved into `copyPayloads`' `{ clear: true }` path after `assertPlainDirectory`; extension build copies before any mkdir | `tools/content/test/payload-index.test.mjs` — "clearing the payload root refuses a symlinked build root before deleting anything" (copier and browser helper) |
| Merged terrain pack bytes changed without a version bump (#4816); released-set label stale | #4845 | `terrain-outdoor` 1.0.1; `RELEASE`/catalog/payload index `basic-demo-0.3.0`; regenerated | `content:generate --check`; `content-pack.test.ts` expects 0.3.0; catalog shows terrain 1.0.1 |

Also in this round: #4844 (test typecheck fixture under `exactOptionalPropertyTypes`) — fixed and verified by `pnpm typecheck`.

### Post-merge delta review (DeferredReview at cc771b23b)

| Finding | Issue | Fix | Test that proves it |
|---|---|---|---|
| The `extensionUri: undefined` fallback was unreachable in production, existed only for a fake context, and left the real missing-payload path untested | #4848 | `newProjectStarters(vscode.Uri)` is required again and async: stats every deferred asset, warns by name and offers the plain catalogue when missing; command awaits it. Fake models a real context and records warnings. | `new-project-vscode-command.test.ts` — "a missing title payload keeps the plain Demo and says why" and "the title is offered and installed when the packaged payload is present" (real 44 MB MP4) |

### Delta P3s (TitleReview at 196bca5437)

| Finding | Issue | Fix | Test that proves it |
|---|---|---|---|
| The payload check ignored the stat result (directory/zero-byte/truncated file passed) | #4849 | Require `FileType.File` and `stat.size === entry.bytes`; mismatch warns and offers the plain catalogue | `new-project-vscode-command.test.ts` — "an incomplete title payload is reported and the plain Demo is offered immediately" |
| Awaiting the non-modal warning delayed the picker until dismissal | #4850 | Fire-and-forget the warning and return the plain catalogue immediately | same file — "a pending warning does not stall the New project picker" |

### Delta P3 (TitleReview at 5d891843f8)

| Finding | Issue | Fix | Test that proves it |
|---|---|---|---|
| The incomplete-payload test seeded a directory, so the size branch never ran | #4851 | Added a wrong-sized (3-byte) payload case | `new-project-vscode-command.test.ts` — "a wrong-sized title payload is reported and the plain Demo is offered" |

### Delta P3s (DeferredReview at d4cd47113)

| Finding | Issue | Fix | Test that proves it |
|---|---|---|---|
| The fire-and-forget warning could reject unhandled | #4853 | `void showWarningMessage(...).then(undefined, () => undefined)`; picker still immediate | `new-project-vscode-command.test.ts` — "a rejected warning does not become an unhandled failure" |
| One catch reported permission/transient errors as missing/incomplete | #4852 | `FileNotFound` → "missing", other stat failures → "unreadable", bad type/size → "missing or incomplete"; never blocks | same file — "an unreadable payload is reported as unreadable, not missing" |

### Optional wording P3 (DeferredReview at 953fc71412)

| Finding | Issue | Fix | Test that proves it |
|---|---|---|---|
| Unreadable payloads were told only to reinstall | #4854 | Warning advice varies: missing/incomplete → reinstall; unreadable → retry, then reinstall | `new-project-vscode-command.test.ts` — NoPermissions case asserts "Retry, and reinstall" |

### Package-boundary delta (DeferredReview at f6f2f24048)

| Finding | Issue | Fix | Test that proves it |
|---|---|---|---|
| Extension build imported `@tk-reawakened/content-tools` without declaring it | #4858 | `extensions/editor` added to the workspace with the devDependency; lockfile updated | `pnpm install --frozen-lockfile`; module resolves from `extensions/editor`; lint/typecheck/build pass |
| Host-level `copyDeferredPayloads` clear test was dropped | #4857 | Load `tools/browser/bundles.mjs` by absolute `import()` URL and assert the symlinked-build-root refusal | `payload-index.test.mjs` — clear test also calls the browser helper; 11/11 |
