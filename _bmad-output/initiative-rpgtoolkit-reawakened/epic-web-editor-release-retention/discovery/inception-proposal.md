# Draft epic: Keep working in a web editor release, with Help that matches

**Status:** Approved 2026-12-14; inception record for Epic 36.  
**Scope:** Hosted editor release operations and the handoff to the documentation site. One new epic, not a reopening of the canary work or a second documentation-site epic.

## Outcome

A creator can bookmark a web editor minor line and keep making a game without being moved to a different minor release. They can see their exact running build and get Help for that build. Maintainers can publish a compatible patch, keep old lines available without promising routine support, or stop serving an unsafe build without touching a creator's project or taking down the docs.

## Requirements and acceptance

| ID | Upstream | Done when |
|---|---|---|
| WR-1 | CAP-12 | The default address opens the latest stable release. A `major.minor` link follows only the selected safe patch on that line. Exact tagged artifacts are retained privately, including the matching player and release metadata; exact patches are not a public stable pinning promise. The canary keeps its own address and latest-green-main workflow; it cannot retake the stable address after cutover. |
| WR-2 | CAP-12 | The editor identifies its exact running version and offers an older-stable or newer-beta notice where applicable. Notices never change the version, reload an active session, or mutate project data. Switching versions cannot silently upgrade or downgrade files, lose in-progress edits, or make a compatible project disappear from the older minor merely because a newer one was opened. An incompatible writer must be refused before any write. |
| WR-3 | CAP-19 | Online Help in each stable or beta build opens that build's docs, including deep links; bundled Help keeps working. Docs with identical content may share a snapshot; a floating alias must not send an older running build to newer instructions. A retired editor's docs remain available. Epic 33 owns bundled Help and creator content; the website owns navigation, version selection, search and publishing. This epic owns the editor's online links and the release handoff. |
| WR-4 | CAP-12 | Deliberately tagged betas have direct links on the established beta origin, show when a newer beta is available, and do not inherit stable's project list or browser-stored files. The beta onboarding choice for real projects must be settled before implementation; a separately named copy must be possible without touching the original. Neither beta nor canary is promoted to stable automatically. |
| WR-5 | CAP-12, CAP-19 | Safe older minor lines remain runnable by default. Routine fixes target current stable; an older line may get a new patch for a compelling incident such as a breach or a broadly affecting P0. An unsafe hosted build can be disabled without deleting its artifact or docs. If there is no safe replacement on that line, its URL explains what happened and links to a safe release; it does not silently move the creator to another minor. The hosted guarantee does not cover already downloaded or offline copies. |

## Boundaries

This epic owns the stable and beta web launch paths, release artifacts, editor notices and Help handoff, and the operator's promote, patch, retire and restore controls. It does not own desktop or marketplace release schedules, project synchronization, a project-format migration policy, docs content or search, or keeping individual canary builds indefinitely. Use the existing host/platform-services boundary and command registry. Retain the shipped editor's security headers and license notices on all launch paths.

## Decisions and open choices

- **Decision:** Use minor granularity for public stable pins, apply SemVer to patches, retain exact builds in durable storage, and show a polite notice on older stable versions. Keep canary separate from deliberately published betas and stable releases.
- **Decision:** Help follows the editor build in use. Documentation outlives a disabled editor. Safe older minors stay runnable by default without routine support; maintainers reserve the right to disable an exploitable hosted version.
- **Decision:** Give betas direct URLs and advertise a newer beta without switching sessions. Reuse the three origins already assigned in Epic 9.
- **Assumption to confirm before story 4:** Beta is *copy-first*, with explicit original-folder access only where the editor can verify it supports safe writes and no upgrade is needed. Copy-only is the safer alternative; it changes onboarding, not the release routing.
- **Open question for story 4:** When should an old beta stop launching? Proposed default: keep safe betas runnable during their target release cycle, then keep their links as explanatory landing pages pointing to stable. Do not apply that expiry to stable minor lines. Settle before the first public beta.
- **Proposed routing detail:** If current stable is withdrawn, the unpinned default opens the newest remaining safe stable release, with a notice if it is older; if there is none, it shows an unavailable page. A minor pin never falls across minor lines, and neither change reloads an open editor session.
- **Implementation choices:** Select durable private storage and establish how release metadata is published in story 1; R2 is a candidate, not a requirement. Story 2 owns the strategy for keeping stable minor builds from interfering through browser storage, cached code and service workers. Prove outcomes, not a prescribed cache layout.

## Story breakdown

### 1. Publish a versioned release and resolve it in staging

- **Covers:** WR-1, WR-3. **After:** 9.38 ([#5117](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5117)). **Risk:** medium.
- **Deliver:** Own the shared release record and promotion seam: exact version, channel, artifact identity, matching player, docs identity/link, and availability; keep immutable tagged artifacts private and wire a single minor link through to a complete staged release.
- **Verify:** From a tagged staging release, follow its minor link, create and save a disposable project, run it in that release's player, resolve the release record's fixture Help link and restore the exact asset set by digest. An incomplete upload cannot be promoted and the private archive refuses anonymous downloads. Use a fixture docs endpoint here; no Help command changes or live website prerequisite.

### 2. Keep stable minor pins and projects safe across releases

- **Covers:** WR-1, WR-2. **After:** 1. **Risk:** high.
- **Deliver:** Add the default and stable minor selectors, update notices, and version-safe browser project/session handling. Expose the exact running version and a shared notice path that beta can reuse.
- **Verify:** Promote a patch and a newer minor in staging. Fresh default and pinned links show the versions they really loaded, the old pin moves only to its patch, and its polite notice points to current stable. An already-open tab keeps its own version, player and unsaved work, including when the creator follows an update link. On the same profile, prove the older pin still finds and saves a compatible project after using a newer minor, without changing the file's format version. Exercise both a fresh incompatible open and a stale save from an already-open old tab after the newer editor rewrites the backing file: neither can write the incompatible bytes or discard pending edits. Cover folder-backed and browser-storage projects, including an installed or cached editor.

### 3. Connect editor Help to released documentation

- **Covers:** WR-3. **After:** 1; cross-repo [website#4](https://github.com/tk-reawakened/website/issues/4) supplies the published link contract (use its stated [website#3](https://github.com/tk-reawakened/website/issues/3) prerequisite, not a duplicate implementation).
- **Deliver:** Use the release record for online Help links without replacing the bundled Help owned by Epic 33. Website #3 can use a preview release record to prove its links; website #4 consumes staging records and returns matching snapshot and topic URLs. For a public candidate, the product supplies the exact content and topic IDs, and the website acknowledges those deep links before launch. Neither repository waits for the other's production cutover.
- **Verify:** With two visibly different staging snapshots open, follow the same topic from both editors and reload each URL; the links and search match the selected snapshot. Use representative beta, shared-snapshot and withdrawn records without needing those launch paths already implemented. Bundled Help still works offline. Missing required snapshots or topics prevent public promotion rather than falling back to latest.

### 4. Publish opt-in betas without exposing stable projects by default

- **Covers:** WR-2, WR-4. **After:** 2; use story 1's contract and story 2's notice surface. **Risk:** high.
- **Deliver:** Stage named betas at direct URLs on the beta origin and implement the chosen project-copy and beta retention policies. Record the owner's answers on original-folder access and expiry before building this story, including exactly which actions are allowed or refused and what an expired URL shows. Public activation belongs to story 6.
- **Verify:** Open staged beta.1 by direct URL, publish beta.2 to staging, then confirm beta.1 advertises beta.2 but does not load it or move the stable default. Stable recents and browser-owned projects do not appear in beta. Edit a separately named copy made via the supported folder/ZIP path and prove the original is unchanged. Check both allowed and refused original-folder actions under the approved policy and what a retired beta URL shows.

### 5. Patch or disable an unsafe hosted build

- **Covers:** WR-5. **After:** 2, 4. **Risk:** high.
- **Deliver:** Add a documented, access-controlled and auditable incident procedure that can disable a stable or beta build independently of the stored artifact, move a minor pin to a verified patch on the same line, and avoid giving alternate served URLs a way to launch retired code.
- **Verify:** Use a staging release-state matrix for the stable default, minor pin, exact beta launch URL, fixture docs and private archive. Exercise normal older-minor retention, same-line replacement, withdrawal with and without a safe alternative, and restoration with a new compatible patch. Check all served launch paths after a documented cache propagation bound, including returning online browsers with an old cached editor. Verify an operator can still retrieve the withdrawn artifact by digest and anonymous access is refused. State and demonstrate the limit for offline copies; do not wipe project data or force-reload active sessions.

### 6. Rehearse public beta and cut over the stable release channel

- **Covers:** WR-1, WR-2, WR-3, WR-4, WR-5. **After:** 3, 5; for public activation, use the real candidate's matching creator topics from [33.43 #4798](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4798) and first-game guide where linked from [33.44 #4799](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4799), published via [website#5](https://github.com/tk-reawakened/website/issues/5). **Risk:** high. **Operator action:** production credentials, host routing and activation require the authorized release operator.
- **Deliver:** Rehearse promotion, patch, disable and recovery before the first public beta. Require verified docs deep links and a working withdrawal control for every public beta and stable release. Before handing the stable hostname over at the first stable release, remove the canary's redirect step and drain or cancel runs that can still deploy it. Publish the availability, exceptional support and safety withdrawal policy.
- **Verify:** Rehearse two stable minors and a beta with matching Help, including real beta and retired-release docs links. On the public stable and beta launch paths check shipped security headers and accessible license notices. At stable cutover, reopen online from a profile with the earlier offline editor installed on the stable origin: it reaches tagged stable, stored projects remain accessible, and an already-open dirty session is not force-reloaded. Check first launch, save, Run and Help; confirm a later canary deployment affects only canary.

## Sequence and ownership notes

- Story 1 is the tracer: deployment, artifact, launch route, project/Run and a fixture docs link through staging. After it, the Help handoff (3) can proceed separately from stable and beta routing (2 → 4 → 5). Story 3 owns online Help integration; story 2 owns shared notice UI; story 4 owns beta copy onboarding. If implementation plans identify a shared file beyond those interfaces, sequence those edits rather than racing them.
- Epic 33 owns bundled Help and the creator guides; the website stories own their republishing and the docs platform. This epic will not mirror those implementation stories. The temporary `#5117` redirect remains until the release path is ready; it is not a permanent hosting dependency.
- Proposed decision: no stand-alone refactor sweep. Story 6 owns removal of temporary release routing and checks the final seams; each prior story removes its own staging-only scaffolding.

## Sources

- Owner roundtable: stable per-minor retention, matching Help, beta links, exceptional backports and the right to disable unsafe hosted versions.
- [Initiative capabilities CAP-12 and CAP-19](../../spec-rpgtoolkit-reawakened/spec-rpgtoolkit-reawakened.md#capabilities), [architecture spine](../../architecture-rpgtoolkit-reawakened/architecture-rpgtoolkit-reawakened.md), [existing web-runner packaging breakdown](../../epic-web-runner-packaging/tickets.toml), and [canary channel separation #5117](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5117).
- [ADR 0022: shared editor authoring contracts](../../../../docs/adr/0022-shared-editor-authoring-contracts.md), [ADR 0038: editor commands](../../../../docs/adr/0038-every-editor-action-is-a-registered-command.md), and [ADR 0048: browser-stored projects](../../../../docs/adr/0048-browser-storage-projects.md).
- [Website issue #3: release links](https://github.com/tk-reawakened/website/issues/3), [website issue #4: versioned docs](https://github.com/tk-reawakened/website/issues/4), and [Semantic Versioning](https://semver.org/).
