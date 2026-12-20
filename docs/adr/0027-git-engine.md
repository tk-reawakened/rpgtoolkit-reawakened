# ADR 0027 — Git engine candidate inventory and conditional recommendation

* **Status:** Accepted (2026-12-15), by the owner's issue #1829 implementation direction selecting `isomorphic-git@1.45.12`. Production adoption remains gated on the G6 and same-selected-folder host proofs below.
* **Date:** 2026-11-12
* **Context documents:** [0022](0022-shared-editor-authoring-contracts.md) D13 (Git is a capability), [0003](0003-permissive-licences-acceptable.md) as amended by [0034](0034-tiered-dependency-licence-policy.md), [guardrails](../guardrails.md) G6 (licence gate) and G7 (clean-room provenance), [0026](0026-editors-are-registered-by-document-kind.md).
* **Does not reopen:** ADR 0022 D13.1, D13.2, D13.4 and D13.5; the exclusion of push, pull, remotes and credentials; ADR 0003's direct-dependency threshold; or G7. Current G6 tiering is defined by ADR 0034.
* **Amends if accepted:** the wording of ADR 0022 D13.3, "the user's installed `git` in desktop". See Decision 3.

## In plain terms

ADR 0022 says the editor must show which game files changed, preview the change, and record a commit, and that it must work without Git. The previously recommended published Git package contains LGPL code despite its MIT package metadata and is blocked by G6. The owner selected isomorphic-git 1.45.12 for this shared surface; it may not ship until the exact production closure, complete notices, and both selected-folder host integrations pass their gates.

## Context

- ADR 0022 D13.3 defines the standalone surface: status of changed documents, diff preview, stage and commit, and a read-only log, behind a platform-services `scm` interface. It leaves the engine open and says the choice is gated by G6.
- G6 requires direct production dependencies to be rated Bronze or better on the Blue Oak list; known transitive dependencies may use licences outside that list if they permit our actual use and redistribution and are not copyleft or restricted. Copyleft, restricted, unknown, missing or unclassifiable licences are blocked at either tier.
- At the time of this inventory, the repository gate was `tools/licences/check.mjs`, run as `pnpm run licence`, with `minimumRating` set to Bronze and MS-PL blocked. That pre-amendment gate applied the rating to the whole tree. ADR 0034 requires the checker to distinguish direct from transitive dependencies. The evaluator handles AND, OR and parentheses but not SPDX `WITH` exceptions: `GPL-2.0-only WITH GCC-exception-2.0` is rejected as a malformed expression.

## Candidates

| Candidate | Where it runs | Licence | G6 result |
|---|---|---|---|
| isomorphic-git 1.44.13, with `@isomorphic-git/lightning-fs` 4.10.5 and `diff` 8.0.2 | Browser/desktop candidate; adapter and runtime claims unverified | Package metadata: MIT, MIT, BSD-3-Clause | **Blocked:** published isomorphic-git includes LGPL-3.0-or-later code (finding 3). Metadata alone was a false pass |
| isomorphic-git 1.45.12, with `@isomorphic-git/lightning-fs` 4.10.5 and `diff` 8.0.2 | Browser/desktop candidate; same-root host adapters not yet proven | MIT, MIT, BSD-3-Clause | **License classification passes** in the 23-package fixture; product notices and host integration remain gated |
| simple-git 4.0.2 | Desktop only; drives a `git` binary the user has installed | MIT (direct package) | Direct package metadata passes; transitive closure is not inventoried, so candidate G6 status is unverified. Not usable in the browser |
| nodegit 0.27.0 | Desktop, native | MIT (wrapper) | Fails on its libgit2 component (finding 1) |
| wasm-git 0.0.17 | Browser, WebAssembly build of libgit2 | None declared | Blocked: licence unknown (finding 2) |

**Finding 1, libgit2.** libgit2's `COPYING` declares GPL-2.0 with a linking exception. G6 rule 2 blocks GPL-2.0 by name, and the gate cannot model the exception. A libgit2-based engine therefore needs an ADR exception, and this ADR does not propose one. This reads the licence file for policy purposes. It is not a legal opinion.

**Finding 2, wasm-git.** The npm package has no `license` field. Its README has no licence statement. GitHub reports the repository licence as `NOASSERTION`. Its build wraps libgit2, so finding 1 applies as well. G6 rule 2 blocks unknown licences.

**Finding 3, embedded LGPL.** The published isomorphic-git 1.44.13 package's [path join implementation](https://github.com/isomorphic-git/isomorphic-git/blob/v1.44.13/src/utils/join.js) identifies code copied from `@zenfs/core/path` as `LGPL-3.0-or-later`; it also appears in the published root bundles. The package-level MIT declaration does not make that separately licensed code eligible. The previous metadata-only inventory reported a false pass ([#2867](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2867)). No tree-shaking or notice removal changes its licence.

An independently evaluated source derivative replacing the entire ineligible module with the [earlier MIT re-export](https://github.com/isomorphic-git/isomorphic-git/blob/ee6c7f5fb9ed65ce6daaf77ff6977a934a9bc1e8/src/utils/join.js) is a possible candidate, not an accepted dependency. Its actual source, complete notices, browser and desktop operation, safety, and host integration must pass their gates before selection.

## Licence inventory

The reproducible fixture pins the direct dependencies in `tools/licences/fixtures/git-engine/package.json`; `package-lock.json` resolves its npm dependency closure. The inventory records package metadata and discovered licence files. Package metadata and a clean root licence file alone do **not** establish the licence of embedded code; the published bundles must also be examined, and incomplete evidence is not a G6 pass.

Reproduce from the repository root with the pinned fixture lockfile:

```sh
npm ci --ignore-scripts --no-audit --no-fund --prefix tools/licences/fixtures/git-engine
node tools/licences/inventory-git-engine.mjs --check
```

`--check` compares the generated inventory with the committed result without
rewriting it and exits nonzero if any identified licence fails. For this pinned
1.45.12 fixture it should report 23 packages and zero identified failures. The
scanner examines explicit SPDX identifiers in root `index.js` and `index.cjs`
only; a clean result is not a complete licence audit. The source-map and
third-party notice checks in this ADR are additional manual evidence. Run
`node tools/licences/inventory-git-engine.mjs --write` separately only when
intentionally regenerating the committed inventory.

The original committed inventory recorded the 1.44.13 package tree and two identified LGPL failures in its published root bundles. The fixture and inventory are now pinned to the 1.45.12 candidate; its complete package list and integrity hashes are recorded in [`inventory.json`](../findings/git-engine-g6-inventory/inventory.json). The candidate closure contains 23 locked package entries with identified SPDX terms; the 1.45.12 root-bundle scan reports MIT only. The three packages lacking separate licence files are resolved by the exact release package manifests and source evidence described below; an absent file is not being treated as unknown licence evidence. This establishes candidate licence classification, not full G6 notice closure: ADR 0034 requires every shipped package and bundled third-party file to appear with its applicable licence text, attribution and source/release identification. `tools/licences/check.mjs` currently checks that production dependency names occur in `THIRD_PARTY_NOTICES`; it does not verify full licence text or attribution completeness.

Historical direct-package evidence for the blocked release:

| Package | Locked version | Declared SPDX | Licence-file evidence | G6 |
|---|---|---|---|---|
| isomorphic-git | 1.44.13 | MIT | `LICENSE.md`, SHA-256 `b916888fb16893c3a1df138543f994b96bb6892d74b6777c3a080d9cd2520c48`; published bundle includes LGPL code | **fail** |
| @isomorphic-git/lightning-fs | 4.10.5 | MIT | `LICENSE`, SHA-256 `df563bf6740c35bef4afefe212b1227499bddd83c39283bbe8a07b4d89c17cf1` | pass |
| diff | 8.0.2 | BSD-3-Clause | `LICENSE`, SHA-256 `eda81a415869e67809f6a9f3fd6056062cb83a462118e07eec5e92b2e0c40ce9` | pass |

## Follow-up evidence (2026-12-15; not an approval)

The candidate fixture is now pinned to `isomorphic-git@1.45.12`, `@isomorphic-git/lightning-fs@4.10.5`, and `diff@8.0.2`. The npm tarball integrity for isomorphic-git matches registry metadata (`sha512-6vlUvw9atv92S/QpI8e8cjpPOr0BRJR3xkZeAbAepvUxNVCdjRFJ4swFRsEJrfccr6eJgOZKGr3AZt5mywNftw==`); the lockfile resolves 23 packages. `node tools/licences/inventory-git-engine.mjs --write` generated `inventory.json` with zero identified licence failures. The three direct packages rate MIT (Silver), MIT (Silver), and BSD-3-Clause (Bronze), respectively. Every package in the locked closure has an SPDX declaration accepted by the configured G6 policy. The published isomorphic-git root ESM and CJS bundles identify MIT only; this distinguishes 1.45.12 from the prior 1.44.13 artifact, whose published root bundles identify LGPL-3.0-or-later and remain blocked.

The exact npm tarballs have no separate licence file for `clean-git-ref@2.0.1`, `diff3@0.0.3`, or `minimisted@2.0.1`. Their package manifests declare Apache-2.0, MIT, and MIT, respectively. This establishes package-level licence classification, not notice completeness.

The npm registry metadata pins the releases to these upstream source commits: [`clean-git-ref` `bf3c8af`](https://github.com/TheSavior/clean-git-ref/tree/bf3c8afc8032bcdc6a53634c18b601dc6df478fb), [`diff3` `4223f1d`](https://github.com/axosoft/diff3/tree/4223f1d38a04a68d4f888f37e6b9ccd9ef201995), and [`minimisted` `95fdfb8`](https://github.com/kt3k/minimisted/tree/95fdfb8d6efb9546c1117854fe3a58105f6332ce). In `diff3@0.0.3`, both `diff3.js` and `onp.js` carry the complete MIT grant: `diff3.js` names Tony Garnock-Jones and LShift Ltd. (2006, 2008); `onp.js` names Tatsuhiko Kubo (2013). Preserve both file notices; the package manifest's author field (`Tyler Wanek`) does not replace them. The `clean-git-ref` and `minimisted` tarballs have no LICENSE/NOTICE file or copyright/licence header in their JavaScript, README, or package manifest; those manifests name Eli White and Yoshiya Hinosawa as authors. The author fields are the only attribution supplied in those releases and do not independently establish copyright holders, so do not invent copyright lines or years. No copyleft identifier or alternative licence term appears in these exact package manifests. The current `THIRD_PARTY_NOTICES` has no entries for these candidates. If selected for production, notice closure still requires the applicable full licence texts, available author attribution, source/release identification, and both `diff3` file notices; do not infer a waiver from absent upstream files.
@@@:end

The `index.umd.min.js.map` contains 305 source entries and identifies seven bundled dependency packages (`async-lock`, `clean-git-ref`, `crc-32`, `diff3`, `ignore`, `pako`, `pify`). All seven are in the 23-package closure with known non-copyleft SPDX terms. The distributed UMD `.LICENSE.txt` preserves path-browserify/Node and crc-32 notices; other applicable package attributions and licence texts still have to be carried into the product notice if those bytes are redistributed. This review, together with the package-level lock inventory and root-bundle scan, is the candidate's full licence classification evidence; the automated checker itself still scans only root bundle SPDX markers, not arbitrary source-map content.

The existing browser proof used LightningFS, an IndexedDB-backed virtual filesystem. It exercised repository init, status, text/binary blob reads, stage, commit, and log and verified that an unstaged edit survived a commit. It did not access the user-selected folder or its `.git`. The web host already owns the selected `FileSystemDirectoryHandle`; `createWebFileSystem` adapts it to `FileSystemService`, which provides list/read/write/create-folder/stat/delete and maps browser permission failures. Isomorphic-git's documented promise-based interface requires read/write/list/create/delete/stat/lstat operations, so a narrow adapter over this existing service is feasible for ordinary files; `rename` is not in the documented minimum. The browser service currently does not surface links, while isomorphic-git documents readlink/symlink as optional for repositories containing symlinks, so link handling remains an explicit compatibility question. [Isomorphic-git filesystem contract](https://isomorphic-git.org/docs/en/fs). LightningFS or OPFS stores a separate virtual tree, not the selected project folder, and would require import/export reconciliation to change the user's actual project. The attempted OPFS probe did not launch: Playwright's Chromium download timed out at 150 seconds. This is not evidence that an OPFS adapter works or fails. No same-root adapter has been exercised; acceptance must cover permissions, `.git` visibility, binary blobs, staged-only commits and repository symlinks.

Desktop's `ProjectFiles` root is selected and held by the main process; the renderer's `EditorBridge.fs` request includes a project ID. The inspected bridge exposes filesystem operations but no SCM/Git request, Git subprocess, or repository adapter. The documented Node path can pass native `fs` directly to isomorphic-git, so the smallest shared-engine design is a new project-ID-bound, allowlisted SCM bridge implemented in the main process against the current project root, rather than arbitrary renderer file/process access. That is feasible from existing host ownership but remains unimplemented and untested; it must prove the selected-project binding, project-close behavior, and only-staged commit semantics. [Isomorphic-git filesystem contract](https://isomorphic-git.org/docs/en/fs).


**Engine selected; production adoption gated.** The owner selected isomorphic-git 1.45.12 through the implementation direction for issue #1829. Its 23-package fixture passes candidate licence classification, but its full production notices, `scm` contract, same-selected-folder browser adapter, and project-bound desktop bridge must pass their checks before release. The fixture inventory alone is not the production G6 result.

## Decision (accepted)

1. **Use isomorphic-git 1.45.12 for the shared browser/desktop engine.** The owner selected this assessed candidate for issue #1829; its license classification passes in the pinned 23-package fixture, unlike 1.44.13, which remains rejected. Production adoption and release remain prohibited until the exact shipped dependency closure and notices pass G6 and the selected-folder host proofs pass.
2. **Use the selected project's real filesystem in both hosts.** In the browser, adapt the existing user-selected `FileSystemDirectoryHandle`; do not put `.git` in a separate LightningFS/OPFS tree. In desktop, provide a project-bound, allowlisted main-process adapter rather than arbitrary renderer filesystem access. This keeps the project folder authoritative and does not change ADR 0022's scope. If either host cannot support this seam safely, return to the engine/host decision instead of adding hidden synchronization.
3. **Keep the current API and scope.** Push, pull, remotes and credentials remain out of scope (ADR 0022 D13.3).

## Consequences

- One isomorphic-git engine avoids two implementations of status/diff/stage/commit semantics; each host still needs a deliberately narrow filesystem adapter.
- LightningFS remains a useful disposable browser test backend, but not the production project's Git store.
- Git support is a subset, not a full clone of Git; unsupported repositories/operations must be reported rather than silently approximated.
- Large-repository performance and conflict behavior remain unmeasured and need targeted acceptance tests.

## Exact blockers before acceptance / implementation

1. Implement or spike the new `scm` service contract and prove `init`/discovery/status, text and binary previews, stage, commit, and read-only log on a real fixture repository through the **same selected-folder root** in Chromium and through the **project-authorized Electron bridge**. Include permission failure and prove a commit contains only staged content.
2. Add the candidate's complete 23-package production closure and every bundled file that reaches the shipped artifact to `THIRD_PARTY_NOTICES`, with exact sources, complete applicable licence texts and attribution. In particular include Apache-2.0 and MIT texts/attributions for the two metadata-only packages. `tools/licences/check.mjs` only checks for package-name mentions, so independently verify text and attribution coverage; then run the production G6 gate against the package that actually ships the feature.
3. Read and cite isomorphic-git's browser-support documentation; measure a representative repository for status/commit latency and memory before accepting large-binary behavior.
4. The owner selected this engine for issue #1829 on 2026-12-15. This ADR does not waive G6 or the selected-folder host proofs: a production dependency or release is permitted only after the exact production closure and complete notices pass G6 and Chromium/Electron proofs use the actual selected project root. Issue #1829's implementation and acceptance gates remain in force.
5. The `wasm-git` licence question is irrelevant to this recommendation; do not pursue it unless the owner reopens that candidate.
6. Verify the normal project verification commands in the PR that implements the accepted decision; this audit did not run the project suite.
