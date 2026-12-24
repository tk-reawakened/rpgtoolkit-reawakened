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

To recover the exact asset tree without rebuilding, supply the recorded digest and a new destination outside the archive:

```sh
node tools/browser/staging.mjs restore "$archive" "$digest" ./restored-editor
```

## What promotion guarantees

- A staging tag is an immutable archive label `vMAJOR.MINOR.PATCH`, not a mutable branch or a public URL. The build supplies the complete inventory from the editor and player offline shells, their workers and licence notices. Do not edit this input or take it from an untrusted uploader.
- Promotion verifies every copied file against the build inventory before binding the tag. Missing or changed files, a reused tag or a failed copy cannot replace a release. The digest covers the versioned manifest including each path and SHA-256. A restore or launch checks the binding and all file digests before use.
- The stage serves only admitted builds’ listed assets, not the checkout or the archive namespace. There is no HTTP promotion, restore or upload endpoint. Only an operator with filesystem access can restore a release. The loopback server is for staging, not a production web server.
