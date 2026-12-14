---
type: epic
title: "Keep working in a web editor release, with Help that matches"
parent: initiative-rpgtoolkit-reawakened
covers: ["CAP-12", "CAP-19"]
assignee: ""
risk: high
tracker_id: "#5177"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5177"
---

# Keep working in a web editor release, with Help that matches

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

## Notes — inception approved 2026-12-14

- **Decision:** Use minor granularity for public stable pins, apply SemVer to patches, retain exact builds in durable storage, and show a polite notice on older stable versions. Keep canary separate from deliberately published betas and stable releases.
- **Decision:** Help follows the editor build in use. Documentation outlives a disabled editor. Safe older minors stay runnable by default without routine support; maintainers reserve the right to disable an exploitable hosted version.
- **Decision:** Give betas direct URLs and advertise a newer beta without switching sessions. Reuse the three origins already assigned in Epic 9.
- **Assumption to confirm before story 4:** Beta is *copy-first*, with explicit original-folder access only where the editor can verify it supports safe writes and no upgrade is needed. Copy-only is the safer alternative; it changes onboarding, not the release routing.
- **Open question for story 4:** When should an old beta stop launching? Proposed default: keep safe betas runnable during their target release cycle, then keep their links as explanatory landing pages pointing to stable. Do not apply that expiry to stable minor lines. Settle before the first public beta.
- **Proposed routing detail:** If current stable is withdrawn, the unpinned default opens the newest remaining safe stable release, with a notice if it is older; if there is none, it shows an unavailable page. A minor pin never falls across minor lines, and neither change reloads an open editor session.
- **Implementation choices:** Select durable private storage and establish how release metadata is published in story 1; R2 is a candidate, not a requirement. Story 2 owns the strategy for keeping stable minor builds from interfering through browser storage, cached code and service workers. Prove outcomes, not a prescribed cache layout.

- Story 1 is the tracer: deployment, artifact, launch route, project/Run and a fixture docs link through staging. After it, the Help handoff (3) can proceed separately from stable and beta routing (2 → 4 → 5). Story 3 owns online Help integration; story 2 owns shared notice UI; story 4 owns beta copy onboarding. If implementation plans identify a shared file beyond those interfaces, sequence those edits rather than racing them.
- Epic 33 owns bundled Help and the creator guides; the website stories own their republishing and the docs platform. This epic will not mirror those implementation stories. The temporary `#5117` redirect remains until the release path is ready; it is not a permanent hosting dependency.
- Decision (approved 2026-12-14): no stand-alone refactor sweep. Story 6 owns removal of temporary release routing and checks the final seams; each prior story removes its own staging-only scaffolding.

- Publication note: 9.38 is already delivered (#5117, merged PR #5118). Story 36.1 cites that prerequisite rather than letting the stale planned row in the local ticket store block staging.

## References

- [Initiative capabilities CAP-12 and CAP-19](https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/_bmad-output/initiative-rpgtoolkit-reawakened/spec-rpgtoolkit-reawakened/spec-rpgtoolkit-reawakened.md#capabilities) and [architecture spine](https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/_bmad-output/initiative-rpgtoolkit-reawakened/architecture-rpgtoolkit-reawakened/architecture-rpgtoolkit-reawakened.md).
- [ADR 0022: editor authoring](https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/adr/0022-shared-editor-authoring-contracts.md), [ADR 0038: editor commands](https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/adr/0038-every-editor-action-is-a-registered-command.md), and [ADR 0048: browser storage](https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/adr/0048-browser-storage-projects.md).
- Editor channels #5117; creator Help #4798; first-game guide #4799.
- Website: [release links](https://github.com/tk-reawakened/website/issues/3), [versioned docs](https://github.com/tk-reawakened/website/issues/4), [republishing product Help](https://github.com/tk-reawakened/website/issues/5).
