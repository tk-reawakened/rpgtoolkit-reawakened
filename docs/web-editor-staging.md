# Rehearse a web editor release

Use a private staging machine to check one minor line before public rollout. This does not publish a Git tag, touch the canary, change DNS or activate a public release. Use a fresh browser profile and a separate loopback origin for each rehearsal: a previously installed editor can otherwise serve its offline copy. The stable and beta policies belong to [Epic 36](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5177).

## Archive, launch and restore

Use a clean, trusted checkout with the locked dependencies installed. On a POSIX host, choose a new or existing owner-only directory on durable storage outside the checkout and outside every web root. Keep it backed up; it is the archive, not a build cache. Only the operator account may write there.

```sh
pnpm build && pnpm browser:build --staging
archive="$HOME/.tkr-editor-archive"
node tools/browser/staging.mjs publish "$archive" v1.2.3
# Keep the printed SHA-256 digest with the release evidence.
node tools/browser/staging.mjs serve "$archive" v1.2.3
```

The staging build puts a separate copy of the two shells and their inventory in `dist/web-release/`. Open the printed minor link. Create a disposable project with a start board, character and start-up program, edit and save its title, reopen it, then choose **Run**. Press Enter at the welcome message to reach the board. Check `/release.json` on the same origin. It names the staging tag, exact version, minor link, availability, artifact digest, matching player entry and script digest, and the build’s fixture Help snapshot and link. Follow that link; it is not the live documentation site. Stop the server before changing the origin’s assignment.

To recover the exact asset tree without rebuilding, supply the recorded digest and a new destination outside the archive:

```sh
node tools/browser/staging.mjs restore "$archive" "$digest" ./restored-editor
```

## What promotion guarantees

- A staging tag is an immutable archive label `vMAJOR.MINOR.PATCH`, not a mutable branch or a public URL. The build supplies the complete inventory from the editor and player offline shells, their workers and licence notices. Do not edit this input or take it from an untrusted uploader.
- Promotion verifies every copied file against the build inventory before binding the tag. Missing or changed files, a reused tag or a failed copy cannot replace a release. The digest covers the versioned manifest including each path and SHA-256. A restore or launch checks the binding and all file digests before use.
- The stage serves just this release’s listed assets at their normal paths, not the checkout or the archive namespace. There is no HTTP restore or upload endpoint. Only an operator with filesystem access can restore a release. The loopback server is for staging, not a production web server.
