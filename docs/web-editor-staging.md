# Rehearse a web editor release

Use a private staging machine to rehearse stable updates before public rollout. This does not publish a Git tag, touch the canary, change DNS or activate a public release. Use a disposable browser profile. Keep the same server and profile throughout a rehearsal to test projects and installed copies across updates. The stable and beta policies belong to [Epic 36](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5177).

## Archive, launch and restore

Use a clean, trusted checkout with the locked dependencies installed. On a POSIX host, choose a new or existing owner-only directory (missing parents are created owner-only too) on durable storage outside the checkout and outside every web root. Keep it backed up; it is the archive, not a build cache. Only the operator account may write there.

```sh
pnpm build && pnpm browser:build --staging
archive="$HOME/.tkr-editor-archive"
node tools/browser/staging.mjs publish "$archive" v1.2.3
# Keep the printed SHA-256 digest with the release evidence.
node tools/browser/staging.mjs serve "$archive" v1.2.3
```

If `publish` fails while flushing, fix the storage and run the same command from the same build again. It flushes the archive and its parent directories and returns the digest, including when the tag was already bound. Different bytes are refused: a published tag is never rebound. Publishing a withdrawn tag again warns that it stays blocked.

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
4. To work on an original folder instead, explicitly select it in beta for verification. The check is read-only. The editor must recognize and reproduce the editable documents without an upgrade. Refuse unsupported versions, formats it cannot safely assess, failed reads, and projects needing conversion. Show the folder name and the risk before asking permission to edit. Cancelling gives no write access. Never remember a folder as an approved original for a later open. Continue checking compatibility when writing, including replacement, upgrades and conflict resolution. A save also refuses a file that no longer holds the content the editor checked just before saving, and keeps both that file and the unsaved edit. The browser cannot check and replace in one atomic step, so a change made during the final replacement can still be lost. Use a ZIP copy for work that needs an upgrade.
5. Publish and select the target stable version (`v1.3.0` here). Its named beta URLs now explain retirement, point to stable, and give instructions for recovering copies. They no longer start that editor. Keep project storage, documentation and private artifacts; do not force a running tab to reload. Export changes before closing it. Do not confuse cycle-end retirement with emergency withdrawal of an unsafe build.

Use the same profile and beta origin for recovery. On the retirement page, download each saved project as a ZIP, then import in stable using browser storage or unpack into a new folder. Do not replace your original. Closing the staging process and starting on a random new port creates a different origin: export before shutting it down.

## Withdraw an unsafe hosted build

Routine fixes target current stable. Backport a patch to an older line only for a compelling incident, such as a breach or a widespread loss of work. Keep safe older lines available; never change a minor bookmark to a different minor. Do not use this procedure to retire a healthy beta.

1. Use only the release operator's account on the machine holding the owner-only archive. Identify the **exact** tag and digest in its build record. Check the other admitted releases for the same problem. Close access to the staging listeners during the incident if you cannot establish which builds are safe. Do not edit an archived build or point an existing tag at a replacement.
2. Run `node tools/browser/staging.mjs withdraw "$archive" v1.2.3 "INC-42: incompatible save"` once for each affected tag, including affected betas. This requires local filesystem access; there is no HTTP control. The private receipt records the tag, digest, operating-system user, UTC time and reason. The digest is the release the tag was published as. A damaged or deleted tag file does not prevent a withdrawal while some release still records that tag. If the records are too damaged to establish the digest, the withdrawal still takes effect and the receipt says `"digest": null`; take the digest from the build record when you report the incident. Keep the receipt with the archive and back it up. A repeated withdrawal cannot overwrite it. If a write or flush fails, stop serving until the operator has verified and durably preserved the receipt.
3. Check `/release.json`, the minor link and the exact editor and player addresses on each listener. On this private host the propagation bound is the **next request after the command succeeds**: no CDN, no HTTP cache lifetime. The newest remaining safe stable becomes the default, with a notice if it is a fallback. A pin selects the highest safe patch on that same line or shows an explanation and a link to a safe release if one exists. No safe stable means an unavailable page. A withdrawn exact build no longer serves executable assets, even through a query, range or alternate spelling. Its documentation stays available; its release record reports it unavailable. Do not expose the incident reason or the archive. Falling back must not reactivate retired betas. The beta recovery page takes its ZIP exporter from the safe stable default, then a safe beta, then the newest older stable that has one; never from a withdrawn build.
4. Verify an installed copy by revisiting its exact link online. Release workers check the server on each new editor navigation before using their offline shell. An HTTP refusal is not a network failure. An already-open tab (including one restored from browser history) is not a new launch: no forced reload or deletion. **Offline or disconnected machines can still run their saved copy**. This is not remote revocation. Tell affected users to stop editing, keep backups and reconnect before reopening. Early private rehearsal builds without this worker contract are restore-only, not candidates for hosted promotion.
5. Restore service with a new, verified, compatible patch. For example, publish `v1.2.4` from a clean build and enter that tag on the staging server's terminal. Check the pin, default, Help, and an existing project's saved bytes, and confirm that the withdrawn build remains blocked after a restart. Restart with the same admitted tags, including the withdrawn ones, to retain explanatory routes and docs. A withdrawn release with a damaged label or manifest does not stop the restart: the server warns and refuses all of its addresses. A damaged release that has not been withdrawn still stops it. Never delete a receipt to re-enable an unsafe release.

## Restore a private build

To recover the exact asset tree without rebuilding, supply the recorded digest and a new destination outside the archive:

```sh
node tools/browser/staging.mjs restore "$archive" "$digest" ./restored-editor
```

## What promotion guarantees

- A staging tag is an immutable archive label `vMAJOR.MINOR.PATCH` or `vMAJOR.MINOR.PATCH-beta.N` (N starts at 1), not a mutable branch or a public URL. The build supplies the complete inventory from the editor and player offline shells, their workers, the recovery script and licence notices. Do not edit this input or take it from an untrusted uploader.
- Promotion verifies every copied file against the build inventory before binding the tag. Missing or changed files, a reused tag or a failed copy cannot replace a release. The digest covers the versioned manifest including each path and SHA-256. A restore or launch checks the binding and all file digests before use.
- The stage serves only admitted builds’ listed assets, not the checkout or the archive namespace. There is no HTTP promotion, restore or upload endpoint. Only an operator with filesystem access can restore a release. The loopback server is for staging, not a production web server.
