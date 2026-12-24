# Rehearse a web editor release

Use a private staging machine to rehearse stable updates before public rollout. This does not publish a Git tag, touch the canary, change DNS or activate a public release. Use a disposable browser profile. Keep the same server and profile throughout a rehearsal to test projects and installed copies across updates. The stable and beta policies belong to [Epic 36](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5177).

## Archive, launch and restore

Use a clean, trusted checkout with the locked dependencies installed. On a POSIX host, choose a new or existing owner-only directory on durable storage outside the checkout and outside every web root. Keep it backed up; it is the archive, not a build cache. Only the operator account may write there.

```sh
pnpm build && pnpm browser:build --staging
archive="$HOME/.tkr-editor-archive"
node tools/browser/staging.mjs publish "$archive" v1.2.3
# Keep the printed SHA-256 digest with the release evidence.
node tools/browser/staging.mjs serve "$archive" v1.2.3
```

The staging build puts a separate copy of the two shells and their inventory in `dist/web-release/`. Open the printed minor link. Create a disposable project with a start board, character and start-up program, edit and save its title, reopen it, then choose **Run**. Press Enter at the welcome message to reach the board. Check `/release.json` for the current stable record, or `/1.2/release.json` for the selected patch. Each names the staging tag, exact version, minor link, availability, artifact digest, matching player entry and script digest, and the build’s fixture Help snapshot and link. Follow that link; it is not the live documentation site.

## Rehearse a patch and a minor

1. Leave an edit unsaved. From a second terminal build and publish `v1.2.4` and `v1.3.0`, each from its own checkout, to the same archive. Publishing alone does not select a build.
2. At the running server's terminal enter `v1.2.4`, then `v1.3.0`, one per line. Only verified tags are selected. The choices last for that server session; pass all the desired tags after the archive path on restart. `/` selects the highest stable version and `/1.2/` selects only the highest approved patch on that line, regardless of promotion order. Unknown lines do not fall back. Bookmark these links, not a build’s internal asset address.
3. Compare the displayed versions in fresh tabs with the original tab. The build path `/builds/1.2.3/` keeps that tab’s editor, offline shell and player together. An older build offers a link to current stable in a separate tab. It never reloads, saves or transfers pending edits. Offline or without a verified newer release, the editor can still identify itself without offering an update.
4. Save a compatible project in the new minor and reopen it on the older line. Both see the same browser project list and permitted folders; a Save keeps the document’s own format version. Repeat with a file the older writer cannot reproduce. Opening it must not offer a writable document. A tab already editing the earlier file must retain its edits and refuse to overwrite the incompatible version, even when resolving a conflict. Keep the newer file and save any local work separately. Never use an original project for this test.

## Rehearse opt-in betas

Owner decision, 2026-12-24 ([#5181](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5181#issuecomment-8021416686)): make a separate copy by default. Editing the original needs a verified opt-in. Retire each beta at the end of its target release cycle.

1. Publish a stable tag and named betas such as `v1.3.0-beta.1` and `v1.3.0-beta.2` using the same private archive. Start `node tools/browser/staging.mjs serve-channels "$archive" v1.2.3 v1.3.0-beta.1`. The first line is the stable link; the second is the direct beta link. Keep both origins running. Never put the beta editor on the stable origin: even different paths would share the stable project registry and browser storage.
2. Enter `v1.3.0-beta.2` on the server's terminal. Revisit `/builds/1.3.0-beta.1/tools/browser/editor-web/index.html` on the beta origin. Its badge still says beta.1. The notice offers beta.2 in a new tab without changing a running session. Neither beta can become the default or a stable minor pin. Betas require an online launch; they do not install offline shells.
3. Start from **File → Download Project ZIP** in stable. In beta, **Import project ZIP…** makes a separately named browser-storage copy. Save and download a fresh ZIP in beta and check that the original project is unchanged. New projects and recent copies in beta use beta storage only. An opened `.gam` session copy stays in memory.
4. To work on an original folder instead, explicitly select it in beta for verification. The check is read-only. The editor must recognize and reproduce the editable documents without an upgrade. Refuse unsupported versions, formats it cannot safely assess, failed reads, and projects needing conversion. Show the folder name and the risk before asking permission to edit. Cancelling gives no write access. Never remember a folder as an approved original for a later open. Continue checking compatibility when writing, including replacement, upgrades and conflict resolution. Use a ZIP copy for work that needs an upgrade.
5. Publish and select the target stable version (`v1.3.0` here). Its named beta URLs now explain retirement, point to stable, and give instructions for recovering copies. They no longer start that editor. Keep project storage, documentation and private artifacts; do not force a running tab to reload. Export changes before closing it. Do not confuse cycle-end retirement with emergency withdrawal of an unsafe build.

Use the same profile and beta origin for recovery. On the retirement page, download each saved project as a ZIP, then import in stable using browser storage or unpack into a new folder. Do not replace your original. Closing the staging process and starting on a random new port creates a different origin: export before shutting it down.

## Restore a private build

To recover the exact asset tree without rebuilding, supply the recorded digest and a new destination outside the archive:

```sh
node tools/browser/staging.mjs restore "$archive" "$digest" ./restored-editor
```

## What promotion guarantees

- A staging tag is an immutable archive label `vMAJOR.MINOR.PATCH` or `vMAJOR.MINOR.PATCH-beta.N` (N starts at 1), not a mutable branch or a public URL. The build supplies the complete inventory from the editor and player offline shells, their workers, the recovery script and licence notices. Do not edit this input or take it from an untrusted uploader.
- Promotion verifies every copied file against the build inventory before binding the tag. Missing or changed files, a reused tag or a failed copy cannot replace a release. The digest covers the versioned manifest including each path and SHA-256. A restore or launch checks the binding and all file digests before use.
- The stage serves only admitted builds’ listed assets, not the checkout or the archive namespace. There is no HTTP promotion, restore or upload endpoint. Only an operator with filesystem access can restore a release. The loopback server is for staging, not a production web server.
