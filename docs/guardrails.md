# Engineering Guard-rails (G1–G7)

> **Status:** Normative. These rules are **binding** for all code in this repository, including code written by AI agents.
> **Why they exist:** [ADR 0001](adr/0001-typescript-core.md) chose TypeScript everywhere. TypeScript does not enforce architecture the way a stricter language would. These seven rules restore what we gave up, and each one is backed by an automated check.
> **Changing a rule:** only through a new ADR that amends this file. Do not "temporarily" ignore a rule.

The key words **MUST**, **MUST NOT** and **MAY** are used as in RFC 2119.

| ID | Rule | Weak spot it hardens | Primary check |
|---|---|---|---|
| **G1** | Step-machine script VM with saveable state | Language async/generators make thread state unsaveable | Lint ban + snapshot/restore test |
| **G2** | Hard package boundaries (pure core; host-agnostic editor UI) | Nothing in TS stops DOM/Node/IO leaking into the core | `tsconfig` libs + lint + dependency graph check |
| **G3** | Determinism (injected clock and RNG, fixed tick) | Easy access to `Date.now`, `Math.random` and frame-time coupling | Lint ban + replay hash test |
| **G4** | Renderers only replay draw lists | Game frameworks want to own the loop and the state | Dependency graph check + review |
| **G5** | Headless golden tests on every change | Regressions are invisible without a reference | CI job (required) |
| **G6** | Licence gate | npm transitive dependencies can quietly pull in copyleft | CI job (required) |
| **G7** | Clean-room provenance | Legacy source is GPL-2 | CI provenance scan + process |

---

### Clause-level enforcement map

Each numbered rule below names its check and the test that proves the check rejects a regression. “Review-only” is explicit: the property depends on meaning or repository-host settings that a local static probe cannot establish. These probes run in the required `checks`/`unit` jobs unless noted. `pnpm guardrails:probes:test` specifically probes the additional editor and renderer lint/graph rules; existing suites remain the probes for the other checks.

| Clause | Automated check | Named probe or review-only reason | Failure / review outcome |
|---|---|---|---|
| G1.1 | Core step budget and scheduler tests | `packages/core/test/battle-actions.test.ts` — “VM instruction cost of one full attack stays inside one thread budget”; `packages/core/test/battle-loop.test.ts` — “a budget-preempted status pass restores and resumes as plain deterministic state” | Test fails if execution exceeds the bounded step contract or cannot resume. |
| G1.2 | `PlainData` type constraint and snapshot/restore tests | `packages/runner-harness/test/corpus.test.ts:99` — 27 sample programs restored from random step counts; `packages/core/test/script-state.test.ts:57` — an actual mid-yield VM state round-trips | Typecheck or snapshot/restore assertion fails for non-plain or non-reproducible interpreter state. |
| G1.3 | Yield / parked-thread runtime tests | `packages/core/test/battle-loop.test.ts` — “a parked pass does not run until an engine tick wakes the thread” | Test fails if a parked operation advances before its wake condition. Review each newly added blocking built-in against the same yield contract. |
| G1.4 | ESLint script-syntax restrictions | `packages/core/test/lint-rules.test.ts` — “guard-rail lint rules fire on exactly the fixtures that name them” | The named lint rule must report the violating fixture and not report clean controls. |
| G2.1 | `packages/core/tsconfig.json` compiler `lib`/`types` plus lint | `tools/guardrails/test/probes.test.mjs` — virtual `window` and `process` references are typechecked with the actual core compiler options and must get TS2304 and TS2591 respectively; `packages/core/test/lint-rules.test.ts` — named lint fixture matrix | The negative compiler probe and core lint fixture must fail on the prohibited DOM or Node global; ordinary `pnpm typecheck` is not the deliberate violation. |
| G2.2 | Core restricted globals/imports and dependency graph | `packages/core/test/lint-rules.test.ts`; `tools/deps/test/graph.test.mjs` — workspace-edge and relative-escape probes | Lint or graph check fails on host/I/O leakage or a prohibited edge. |
| G2.3 | Core runtime-dependency allowlist and workspace graph | `packages/core/test/lint-rules.test.ts` — “the core dependency check covers every runtime dependency section”; `tools/deps/test/graph.test.mjs` — “import not an edge” | Test/check fails on an unapproved package or runtime dependency. |
| G2.4 | ESLint host-module import rules over editor-ui/editor-model and source-only Node-import rules; graph rules `r7-editor-no-node` and `r5-lsp-no-node` | `pnpm guardrails:probes:test` — static/dynamic Node and host imports, including host imports under package tests; `tools/deps/test/graph.test.mjs` — r7 editor and r5 LSP source-vs-test probes | Host modules fail throughout both editor packages; Node built-ins fail in editor and LSP source, while test-only Node imports remain allowed. |
| G2.5 | Dependency graph direction and stale-diagram checks | `tools/deps/test/graph.test.mjs` — committed edge-list and bad-list probes | Graph tests fail on reversed, missing, duplicate, or cyclic dependency edges. |
| G3.1 | Core lint restrictions for clocks, RNG, locale APIs, and Math | `packages/core/test/lint-rules.test.ts` — named lint fixture matrix | The corresponding lint rule must reject each forbidden API. |
| G3.2 | Fixed-tick and seeded RNG tests | `packages/core/test/engine.test.ts:1341` — equivalent elapsed time advanced in different batch sizes; `packages/core/test/battle-actions.test.ts` — the same action stream and seed gives the same state hash, while another seed differs | Test fails if elapsed-time batching changes results or the seed is ignored. |
| G3.3 | Per-tick cross-runner replay comparison | `tools/browser/tests/closing.spec.ts:79–86` — Chromium per-tick state and draw hashes compared with the independent Node reference; headless golden tests | A changed per-tick state/draw result differs from the Node reference or pinned golden. |
| G3.4 | Locale/time-zone lint restrictions and deterministic replay tests | `packages/core/test/lint-rules.test.ts`; replay probes in `packages/core/test/battle-actions.test.ts` | **Review-only remainder:** whether a particular collection's iteration order affects behavior depends on its semantics; review deterministic ordering when iterating collections or building serialized output. |
| G4.1 | Dependency graph public-entry/deep-import restrictions | `tools/deps/test/graph.test.mjs` — “deep import: r2 catches src, dist and import type subpaths, entry is clean” | Graph test fails when a renderer reaches core internals instead of the public API. |
| G4.2 | Renderer import/state lint probes | `pnpm guardrails:probes:test` — each of `GameState` and `TickReport` via named imports and a `TickReport` type query, top-level `let`, and module-scoped `var` even when nested in a block | The statically decidable type and module-binding violations fail by rule name; **review-only remainder:** semantic game-state ownership cannot be distinguished from renderer caches by syntax alone, so review renderer changes against the G4.2 checklist. |
| G4.3 | Renderer behavior and golden tests | `packages/render-webgl2/test/render-webgl2.test.ts` — reusable GPU-plane/cache probes; `packages/runner-headless/test/golden.test.ts` | **Coverage gap (automatable):** there is no test comparing WebGL2 pixels directly with `core/raster` for the G4.3 colour-key/tint case. Until such a regression test exists, review the parity claim and cache invalidation when renderer behavior changes. |
| G4.4 | ESLint and dependency-graph engine-import restrictions | `pnpm guardrails:probes:test`; `tools/deps/test/graph.test.mjs` — resolved and unresolved `r3` probes | Known engine imports fail in TypeScript package files everywhere except `packages/runner-*/src/render/**`, matching the binding G4.4 allowance; similarly prefixed names and unrelated unresolved imports remain clean. |
| G5.1 | Required CI `gate` depends on the headless golden job | `tools/guardrails/test/probes.test.mjs` — parses `.github/workflows/ci.yml`, requires the exact `golden` entry in `gate.needs`, checks the job invokes the golden CLI, and verifies its classifier step guard | Fails if the dependency, invocation, or ADR 0016 deferral guard changes; **review-only:** whether branch protection marks `gate` required is a GitHub repository setting. An allowed ADR 0016 defer reports success without running the expensive step. |
| G5.2 | Headless fixture, snapshot, replay, and golden tests | `packages/runner-harness/test/corpus.test.ts:99` — all 27 programs run and restore at random step counts; `packages/core/test/format-fixtures.test.ts:144,152`, `format-board.test.ts:733`, and `format-battle.test.ts:823` — real legacy format parse/write round-trips; `packages/runner-harness/test/restore-check.test.ts:46` — split-run snapshot/restore hash check; `.github/workflows/ci.yml:380` runs `closing`, whose `packages/runner-harness/src/closing.ts:501–505` checks pinned legacy sample state, draw and pixel outputs | The gate fails when the relevant executed checks fail; the expensive golden/closing steps may defer only under the classifier behavior allowed by ADR 0016. |
| G5.3 | Golden diffs are reviewed as behavior changes | Pull-request golden-change checklist and golden tests | **Review-only:** intent and rationale for a changed reference are judgment calls; reviewers inspect the golden diff and cited behavior. |
| G5.4 | Fixture fetch/validation and provenance-safe fixture tests | `tools/fixtures/test/fixtures.test.mjs:1060` — force-adding a fetched fixture must make `check` exit 1 and name the file; `pnpm fixtures:fetch`; `pnpm fixtures:test` | Fixture checks fail when fetched content is tracked, missing, or has invalid provenance/corpus shape. |
| G6.1 | Production dependency Blue Oak tier evaluation | `tools/licences/test/licences.test.mjs` — direct production dependency tier test | Licence tests fail when an unexcepted direct dependency falls below Bronze. |
| G6.2 | Prohibited / unknown licence evaluation | `tools/licences/test/licences.test.mjs` — GPL, MS-PL, unknown, and compound-expression cases | Licence tests fail for blocked terms at direct or transitive tiers. |
| G6.3 | Third-party notices and bundled-asset inventory checks | `tools/licences/test/licences.test.mjs` — missing notice, hash, and unlisted asset cases | Licence tests fail when a required notice or asset record is missing or incorrect. |
| G6.4 | Licence gate and project licence | `tools/licences/check.mjs:700–717` — checks third-party notices and production/development dependency inventory; `pnpm licence:test`; `pnpm licence` | **Review-only remainder:** the gate does not establish the licence of authored project code or every shipped artifact; review verifies those are released under the stated project licence. |
| G7.1 | Provenance marker scan | `tools/provenance/test/provenance.test.mjs` — GPL header, legacy identifier, and structural VB6 marker cases | Test and scan fail with the marker category and location. |
| G7.2 | PR template docs-citation checklist and provenance scan | `.github/pull_request_template.md` | **Review-only:** reviewers verify each implementation cites the relevant `docs/` sections; a citation's adequacy is semantic. |
| G7.3 | Provenance marker and banned-extension scan | `tools/provenance/test/provenance.test.mjs` — marker and banned-extension matrix | CI scan fails on a source/header marker or prohibited legacy file extension. |
| G7.4 | Documentation-first process | Separate docs-change review before implementation | **Review-only:** whether a spec gap was corrected before code is a sequencing/process fact, not inferable from a final tree. |
| G7.5 | Agent instructions and PR review | `AGENTS.md`, `CLAUDE.md`, and the PR checklist | **Review-only:** whether an agent followed the clean-room instruction requires review of its sources and work process. |
| G7.6 | Extraction log / owner attestation and ADR 0006 process | `docs/spec/` provenance records and ADR 0006 | **Review-only:** owner attestation and extraction-round compliance require a human to verify the recorded provenance. |

---

## G1 — Step-machine script VM with saveable state

**Rule.**
1. The RPGCode interpreter **MUST** be an explicit step machine. Its entry point advances execution by a bounded budget (e.g. `step(budget) → status`) and returns a status such as *running*, *yielded-waiting-for-key*, *yielded-waiting-for-movement*, *sleeping-until*, or *finished*.
2. All interpreter state (instruction pointer, call frames, locals, operand stack, thread table, sleep and wait reasons, error-handler state) **MUST** be **plain data**: JSON-serialisable values only. No functions, closures, class instances with behaviour, `Map`/`Set` inside the state, host handles, or Promises.
3. Blocking RPGCode built-ins (`wait`, `delay`, blocking movement, modal UI) **MUST** be implemented by **yielding a status**, never by blocking or awaiting.
4. Script threads **MUST NOT** be implemented with generators (`function*`), `async`/`await`, Promises, Web Workers or timers.

**Rationale.** E-90…E-96, E-33 and E-120/E-121 (saves include running threads). Requirements R1/R2 in architecture-options §1.

**Enforcement.**
* Lint (scope `packages/core/src/script/**`): forbid generator functions, `async` functions, `await`, `Promise` and `queueMicrotask`.
* Type check: the VM state type **MUST** satisfy a `PlainData` (JSON-value) constraint, so the compiler rejects functions and class instances.
* Test (required): for every sample program in the test corpus, run to a random step count, `JSON.stringify` the state, restore it into a fresh VM, run both to completion with the same inputs, and assert identical results and state hashes.

---

## G2 — Hard package boundaries

**Rule.**
1. `core` **MUST NOT** reference any host environment. That means no DOM or browser APIs (`window`, `document`, `navigator`, `fetch`, `localStorage`, `requestAnimationFrame`, canvas, audio), no Node APIs (`fs`, `path`, `process`, `Buffer`, `node:*`), and no timers.
2. `core` performs **no I/O**. Assets enter as bytes supplied by a runner through the asset-provider interface. Persistence leaves as data through the save interface.
3. `core` **MUST NOT** import any other workspace package except an approved, pure helper package listed in its `package.json`. Runtime npm dependencies of `core` **MUST** be on an explicit allowlist (initially empty).
4. `editor-ui` **MUST** reach the host only through the **platform-services** interface. It **MUST NOT** import `vscode`, Electron, Tauri, Capacitor or any `host-*` package. Host packages contain only platform services and chrome. Every editor feature lands in `editor-ui` first.
5. Dependency direction is fixed: `core` ← `synth` ← `runner-*` / `lsp` / `dap` / `editor-ui` ← `host-*`. Nothing points the other way.

**Rationale.** Architecture-options §2 (the seam) and §8. Keeps runners and editor hosts swappable (VS Code, PWA, desktop).

**Enforcement.**
* `packages/core/tsconfig.json`: `"lib": ["ES2022"]` (no `DOM`), `"types": []` (no `@types/node`). Any host global then fails to compile.
* Lint (`core`, `editor-ui`): restricted globals and restricted imports for every item above.
* A dependency-graph check in CI (e.g. a dependency-cruiser style rule set) asserting the direction in item 5 and the `editor-ui` ↛ `host-*` rule.
* CI asserts that `core`'s runtime dependencies match the allowlist exactly.

---

## G3 — Determinism

**Rule.**
1. `core` **MUST** obtain time only from an injected clock and randomness only from an injected, seedable RNG whose state is part of the save state.
2. Simulation **MUST** advance on a **fixed time tick**. Runners convert real elapsed time into a whole number of fixed ticks. Rendering may interpolate, but game state **MUST NOT** depend on frame rate.
3. Given the same game data, seed and input log, `core` **MUST** produce identical state and draw lists on every runner and machine.
4. `core` **MUST NOT** depend on iteration order that the language does not guarantee, or on locale- or time-zone-sensitive APIs.

**Rationale.** E-04, E-22…E-34, E-70…E-76. Makes G5 possible and keeps saves portable.

**Enforcement.**
* Lint (`core`): ban `Math.random`, `Date`, `Date.now`, `performance.now`, `Intl` and `toLocale*`.
* Lint (`core`), added by [ADR 0002](adr/0002-core-pixels-and-deterministic-maths.md): `Math` is an allowlist (`abs`, `ceil`, `floor`, `round`, `trunc`, `sign`, `min`, `max`, `fround`, `imul`, `clz32`, `sqrt`); every other `Math` member and the `**` and `**=` operators are banned, because their results may differ between JavaScript engines. Other maths comes from `core/fmath`.
* Test (required): replay recorded input logs twice, and once under Node and once in a headless browser, asserting identical per-tick state hashes and draw-list hashes.

---

## G4 — Renderers only replay draw lists

**Rule.**
1. Every renderer (WebGL2, Canvas2D, and any Phaser/Pixi-based one) **MUST** implement the draw-list replay interface and nothing more: it receives a draw list and produces pixels. The single reference rasteriser lives in `core/raster`, is pure, and is not a renderer in this sense: it is part of `core`, so scripts read the same pixels on every runner ([ADR 0002](adr/0002-core-pixels-and-deterministic-maths.md)).
2. Renderers **MUST NOT** own the game loop, hold game state, run game logic, or call back into `core` except through the public runner API.
3. Renderers **MAY** keep caches (textures, glyph atlases), as long as discarding them changes no observable behaviour.
4. Third-party engines (Phaser, PixiJS, Excalibur, and so on), if used, **MUST** be confined to a renderer implementation. Their scene graphs, physics, tilemaps, input and loop are not used for game behaviour.

**Rationale.** Architecture-options §2 and §3 (Option B caveat). Keeps the headless renderer (G5) and every runner equivalent.

**Enforcement.**
* Dependency-graph check: `runner-*` may import only `core`'s public entry point (not internals). Third-party engine imports are allowed only under `runner-*/src/render/**`.
* Required parity criterion: the same draw list rendered by the reference rasteriser in `core/raster` and replayed by the WebGL2 renderer must give exactly the same result for colour keys and tint, and images otherwise within the golden tolerance (part of G5). **Coverage gap:** no current regression test enforces this criterion; it is mechanically testable, but the test does not yet exist.
* Code review checklist item.

---

## G5 — Headless golden tests on every change

**Rule.**
1. A headless runner (Node/Bun, CPU rasteriser, null audio, scripted input) **MUST** exist from milestone 1 and **MUST** run in CI on every pull request as a **required** check.
2. The suite **MUST** cover: format round-trips; scripted play-throughs of the legacy sample games (`build/game/demo`, `build/game/Basic`) with recorded inputs; golden images at defined ticks; G1 snapshot/restore; and G3 replay hashes.
3. Golden files change only in a pull request that says why, reviewed as a behaviour change.
4. Legacy sample games are **test fixtures fetched at CI time** from their source. Whole games are **not** committed to this repository. Small anonymised or authored test fixtures **may** be committed (see G7 rule 3).

**Rationale.** Engine parity checklist ([docs/spec/engine/parity-checklist.md](spec/engine/parity-checklist.md), under [ADR 0007](adr/0007-docs-spec-is-the-normative-specification.md)). Without references, parity regressions are silent.

**Enforcement.** A required CI job. Merges are blocked if it fails or is skipped. The job runs on every pull request and reports a real result; for a change that touches only the inert paths named in [ADR 0016](adr/0016-ci-classified-steps.md), a fail-closed classifier may defer that job's expensive steps, and the job then prints the classifier's reason and still succeeds, so no job is ever skipped and any uncertainty or classifier failure runs everything and fails `gate`.

---

## G6 — Licence gate

**Rule.**
1. Every shipped artefact (npm packages, VS Code extension, web bundles, desktop and mobile builds) **MUST** use only direct third-party production dependencies rated **Bronze or better** on the pinned [Blue Oak Council licence list](https://blueoakcouncil.org/list), unless a specific G6 ADR exception applies. A dependency is direct when it is selected by a shippable artefact's production dependency or build/package manifest. See [ADR 0003](adr/0003-permissive-licences-acceptable.md) as amended by [ADR 0034](adr/0034-tiered-dependency-licence-policy.md). The Blue Oak rating threshold does not apply to transitive production dependencies or third-party content supplied inside a selected dependency. Directly selected standalone assets remain under the existing asset rule: CC0-1.0 or another licence passing the direct-asset test, unless covered by a path-scoped ADR exception.
2. Copyleft of any strength (GPL, LGPL, AGPL, MPL, EPL, EUPL, MS-PL, SSPL), restricted or source-available terms (including non-commercial or field-of-use limits), and unknown, missing or unclassifiable licences are **blocked at every tier**. A transitive component with a known licence outside the Blue Oak list may ship only when its terms permit the project's actual use and redistribution and impose none of those restrictions. A direct dependency rated Lead or absent from the pinned list needs an ADR exception; no G6 exception may authorize copyleft.
3. Every shipped package and bundled third-party file **MUST** be listed in `THIRD_PARTY_NOTICES` with applicable licence text, attribution, source/release identification and any required modification notice. The default SoundFont is FluidR3_GM (MIT notice shipped with it).
4. Our own code is released under MIT and/or Apache-2.0.

**Rationale.** Brief (MIT/Apache), architecture-options §7, and the tiered policy in ADR 0034.

**Enforcement.** A required CI job inventories the full production dependency tree (all workspaces, including extension bundles), marks each component as direct or transitive, applies the Blue Oak Bronze-or-better threshold only to direct dependencies, and fails on copyleft, restricted, unknown, missing or unclassifiable licences at either tier. It also verifies complete notices and bundled-asset records. A dependency vulnerability audit runs in the same job. Lockfiles are committed and pinned. Dev-only tools that are never shipped, bundled or linked sit outside the production-tree scan because they never reach users; each must be named with its licence in [ADR 0002](adr/0002-core-pixels-and-deterministic-maths.md) or a later ADR (currently only `ovsx`, EPL-2.0, used to publish to Open VSX). The scan still fails if such a tool appears in a production tree, and the same job inventories dev-only dependencies and applies the tiered policy unless an ADR names the tool.


---

## G7 — Clean-room provenance

**Rule.**
1. Implementation **MUST** be derived from this repository's `docs/` only. The legacy RPG Toolkit source (GPL-2) **MUST NOT** be copied, translated, paraphrased line by line, or kept open as a reference while writing code.
2. Knowledge flows one way: legacy behaviour is described in `docs/spec/` (the normative specification, [ADR 0007](adr/0007-docs-spec-is-the-normative-specification.md)) and `docs/editor-features.md` as behaviour and byte layouts in our own words. Code then cites the doc sections it implements.
3. **No legacy source files or headers are committed.** G7 is about the GPL-2 *source code*, not about test data: small test fixtures (a few kilobytes of file layout, anonymised or authored from `docs/`) **may** be committed under `packages/core/test/fixtures/`, but whole legacy games and their assets are still fetched at CI time (G5 rule 4). Tables needed for compatibility (e.g. the VGA palette) come from public specifications or are rebuilt from sample data, not from the legacy code.
4. When a doc is wrong or incomplete, fix the **doc** first (in its own commit), then the code.
5. AI agents working on implementation follow the same rules (see `CLAUDE.md`).
6. `docs/spec/` is accepted on the owner's attestation (extraction log round 4, ADR 0007). Any later extraction from the legacy source follows [ADR 0006](adr/0006-clean-room-spec-extraction.md).

**Rationale.** The legacy engine is GPL-2. The new project must be freely licensed.

**Enforcement.**
* A CI provenance scan over source files fails on legacy markers: the GPL licence header text, legacy copyright holder names, legacy module and class identifiers (e.g. `trans3`, `tkCommon`, `CBoardEditor`, `CProgram`, `actkrt3`), VB6 syntax markers, and legacy file headers other than the magic strings the formats need. The marker list is kept in the repo.
* Pull requests implementing behaviour **MUST** cite the `docs/` section(s) they implement (template checkbox).

---

## Exceptions

A **guard-rail exception** is allowed only when an ADR approves it. The code **MUST** carry an inline marker naming the rule and the ADR, e.g. `guardrail-exception: G3 ADR-NNNN`. Lint rejects unreferenced suppressions of guard-rail rules. Exceptions to other owner rules use the shared ledger below. A temporary non-guard-rail exception resolved by an enhancement issue does not need an ADR; a permanent exception must have its reason recorded in an ADR.

### Logging exceptions (Owner rule, 2026-11-11)

The same lifecycle applies to every rule: the guard-rails above, the fast-test rule (ordinary unit tests finish in under 1 second) and the other owner rules in `AGENTS.md`.

1. **Log it, with why.** Code or a test that breaks a rule **MUST** have a logged exception that names the rule, where the break is, and why it is there today, in plain words.
2. **Name the way out.** The exception **MUST** name exactly one of these:
   * **An enhancement ticket**: a GitHub issue labelled `enhancement` whose fix removes the break. Use one when the fix cannot be part of the current change because it makes breaking changes.
   * **A permanent exception**: why no fix is possible or wanted; its ADR records the permanent decision.
3. **Remove it when it is resolved.** Once the enhancement is resolved and the break is gone, the log entry **MUST** be removed in the same change. An entry whose ticket is closed while the break remains means the fix did not fix it: reopen the ticket or write a new one.
4. **Bound what can be measured.** Where a rule is measurable, such as a test's duration, the entry records the limit it may not exceed, so an exception cannot quietly grow.

Log every exception in [`tools/guardrails/exceptions.json`](../tools/guardrails/exceptions.json). Each row names the rule, exact file and test (or source line), why the break exists today, and exactly one resolution: a labelled enhancement issue whose fix removes the break, or a permanent exception with its supporting ADR. Measurable exceptions also have a hard limit. For test-duration rows, use `file#test name` when the title is unique, `file:line` only when that line identifies one test, and `file:line#test name` when several generated tests share a line. A guard-rail row always requires its inline approving ADR marker; the referenced ADR must be accepted and explicitly record that marker. An enhancement resolution tracks removal of that approved break, while a permanent resolution must name the same ADR. The ledger is the source of truth; do not duplicate entries in comments or this document. Keep the inline marker for each guard-rail exception, and include a ledger entry in the pull-request checklist.

The initial ledger/duration checks are warning-only: they do not fail jobs or change existing required gates. CI reads GitHub issue state with a read-only `issues` permission; an API failure is a warning, not a reason to block a merge. Remove an exception when its rule break is gone. If its issue closes while the break remains, reopen the issue or create a replacement.


## Rollout

The checks are created **with the first code commit** (repository scaffolding), not later. Until the code exists, this document is the specification for that scaffolding:

1. Workspace layout and `tsconfig` per package (G2).
2. Lint configuration with the restricted globals, imports and syntax above (G1–G3).
3. Dependency-graph rules (G2, G4).
4. CI workflow with the checks that enforce these rules: `checks` (typecheck, lint, licence, provenance, the dependency graph, catalogue and command docs, and the tests the tools own), `unit` (one shard per test group), **headless golden** (G5) and its **Bun replay**, and a `gate` job that fails unless every one of them succeeded, so a skipped job cannot merge. The repository ruleset requires that single `gate` check, which names the others in `needs`. A job whose steps the ADR 0016 classifier defers still runs, prints why and reports success, so it is not a skipped job and `gate` still requires it.
5. A pull-request template with the guard-rail checklist (already in `.github/`).
