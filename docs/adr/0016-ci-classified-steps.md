# ADR 0016 — Each CI job judges its own applicability: classified steps, no skipped jobs

* **Status:** Accepted. Approved ruling (owner: Jensen, 2026-11-01)
* **Date:** 2026-11-01
* **Amends:** [guardrails.md](../guardrails.md) G5 (Enforcement) and Rollout item 4, by one sentence each; no rule is weakened
* **Context documents:** [G5 and the rollout](../guardrails.md), issue #664 (prior art: closed PR #665, which skipped whole jobs; this ADR rejects that model)

## Summary

In plain terms:

1. **Every CI job still runs on every pull request and still reports a real result.** No job is ever skipped. `gate` still needs every job, and the ruleset's single required check, `gate`, keeps its meaning.
2. **A job decides for itself whether its expensive work is needed.** For a change that touches only inert files (prose and planning records, named below), the heavy steps (installs, builds, replays, emulators) are deferred. The job then says so, in one line, with the evidence, and reports success.
3. **Uncertainty always means "run".** The only way a job says "fine" is a positive, printed determination that nothing it guards could have changed.

## Context

CI runs a fifteen-shard unit matrix, goldens under Node and Bun, a browser lane, a three-OS desktop matrix, an Android emulator and the script dogfood lane. A prose-only pull request pays for all of it.

G5 says the headless golden suite **MUST** run on every pull request as a required check, that merges are blocked if it fails or is skipped, and the rollout says `gate` fails unless every required job succeeded, "so a skipped job cannot merge".

GitHub counts a job skipped by a condition as a success for required-check purposes, and a workflow skipped by a path filter leaves its checks pending. The active ruleset (checked 2026-11-01) requires only `gate`. So a central scheduler that removes jobs would either contradict G5 and the rollout text or need a `gate` that tolerates `skipped`, and a tolerated `skipped` is indistinguishable from a job that silently stopped working. Closed PR #665 took that route.

## Decision

### The model: intelligence lives inside the job

The owner's framing: **the job decides whether it needs to run; otherwise it reports that things are fine.** The job that owns a check is the one that judges whether the check applies. A central scheduler never deletes work before it is dispatched.

Mechanically, a `changes` job classifies the pull request's changed paths and publishes a verdict. Each of `golden`, `golden-bun`, `browser`, `desktop` (each matrix leg), `mobile` and `script-dogfood` always runs. Its first step prints the verdict. Every later step runs unless the verdict is exactly "defer". A job whose steps are all deferred still ends in `success`.

`checks`, `unit` and `gate` are never deferred. The licence audit and provenance scan must see every diff, and `gate` merges the coverage from every unit shard. `changes` and `gate` are never deferred either.

**Mobile amendment (#1935).** While mobile work is paused, Android and any future iOS proof are advisory. The Android job still follows the classifier and retains its proof artifacts. Job-level `continue-on-error` allows CI to succeed if the proof fails, and `gate` has no mobile dependency, so a slow emulator cannot delay the required check.

### "Fine" is evidenced, not asserted

When a job defers it prints one line naming the job, the verdict and the classifier's reason, which lists the inert paths examined:

```text
CI classifier [golden]: DEFER - nothing this job guards could have changed; inert: _bmad-output/example/plan.md
```

When it runs it prints the reason it was forced, so both directions are legible:

```text
CI classifier [golden]: RUN - full: tools/ci/classify-changes.mjs
```

A bare "skipped" is never acceptable: it looks the same as a job that stopped working.

### Uncertainty is never "fine"

The verdict is `defer` only when the classifier positively determined that every changed path is inert. Everything else selects `run`:

* a path that is not on the inert list (including anything under `packages/`, `tools/`, `stock/`, `golden/`, `docs/spec/` or `.github/workflows/`, even a `README.md` there);
* an empty diff, a non-`pull_request` event (so every push to `main`), or a malformed path (absolute, drive letter, `..`, `.` or empty segment, backslash, control character, replacement character);
* a missing or empty verdict, or a `changes` job whose result is not `success`, since a step defers only when `changes` succeeded and its verdict is the exact value `false`.

A **classifier failure** (git cannot produce the diff, the diff cannot be decoded or parsed, the classifier crashes or prints an incomplete or inconsistent verdict, its own unit tests fail) selects `run` **and fails the `changes` job**, which fails `gate`; the dependent jobs still run in full so the pull request gets every result. `gate` also fails if the verdict is absent, if a defer arrives without its `inert:` evidence, or if a defer arrives outside a `pull_request`. A pull request whose base has no classifier yet selects `run` with that stated reason; that is a verdict, not a failure.

### Transport

The diff is `git --no-replace-objects diff --no-ext-diff --no-renames --name-only -z <base sha> <merge sha> --` with `fetch-depth: 0`, `persist-credentials: false` and `GIT_NO_REPLACE_OBJECTS=1`. `--no-renames` makes a rename contribute both its old and its new path; `--no-replace-objects` stops replacement refs from rewriting history under either read. Paths travel through files and the environment, never through a shell command line. The classifier **script** is the base branch's copy (`git --no-replace-objects show --no-textconv <base sha>:tools/ci/classify-changes.mjs`); it and the diff are written to a private temporary directory outside the checkout, executed there, and the directory is removed before the step ends. Within the step, the verdict is computed and published before the pull request's own classifier tests run, and invalid or unresolvable commit SHAs are a classifier failure.

### This is a scheduling optimisation, not a trust boundary

On a `pull_request` event GitHub runs the workflow **from the pull request's head tree**. A pull request can therefore rewrite the `changes` job — print `full=false` itself, skip the base read, delete the test step — and it can equally rewrite `golden` to `exit 0` or delete its steps, with or without this ADR. Branch protection only requires a status named `gate` to report success, so that bypass already exists for every job in this repository. Reading the classifier from the base makes the *script* trustworthy; it cannot make the *invoker* trustworthy, because the invoker is the pull request.

What that means in practice:

* The guarantees here are about **honest** changes. The verdict is computed by base code, a defer must carry its `inert:` evidence, and uncertainty runs everything. That survives a mistake, a stale allowlist, a broken runner, an accidental weakening, and a `git replace` in the environment — the last is proven by a test that runs the real step against armed replacement refs.
* It is **not** a security control against a pull request that edits `.github/workflows/`. The control that matches that threat is review. [`CODEOWNERS`](../../.github/CODEOWNERS) assigns `.github/workflows/**` and `tools/ci/**` to the repository owner, which **requests** an owner's review on those changes. It does not block a merge yet: that needs the default-branch ruleset's "Require review from Code Owners" setting, and with the owner as the only collaborator nobody else can supply the approving review, so it is intent until a second reviewer exists. Treat a green `gate` on a diff that touches the workflow as a scheduling result, not as evidence that the workflow is unchanged.
* `gate` recomputes the changed paths itself and fails if a `defer` verdict arrives while the diff touches `.github/workflows/**` or `tools/ci/**`. That catches a stale classifier, a bad merge, or an honest mistake; it does not stop a determined author, because `gate`'s own steps are as head-controlled as every other job. It is recorded here as belt-and-braces, not as a guarantee.
* `pull_request_target` is **rejected**: a workflow that then executes head content hands secrets and a write token to untrusted code, which is strictly worse than the problem.

### The inert set

Only these paths are inert, because they are read by people and not by any lane:

| Path | Why it cannot move a hash or change a lane |
|---|---|
| root-level `*.md` (`README.md`, `CONTRIBUTING.md`, `AGENTS.md`...) | Prose for people; no job reads them |
| `docs/guardrails.md` | The rules as prose; the checks that enforce them live in code |
| `docs/adr/**/*.md` | Decision records |
| `docs/**/*.md` except `docs/spec/**` | Human-facing documentation; no CI lane reads it (provenance skips `docs/`) |
| `_bmad/**`, except `_bmad/method/scripts/**`, `_bmad/scripts/config_utils.py`, `_bmad/config.toml`, `_bmad/custom/config.toml` and `_bmad/custom/ticketing-store-config.toml` | Installed BMad framework, except the resolver and config inputs that `checks` uses through `pnpm bmad:tickets:test` |
| `.github/ISSUE_TEMPLATE/**/*.{md,yml,yaml}` | Issue forms; GitHub reads them, CI does not |

It deliberately **excludes**: all of `packages/`, `tools/`, `stock/`, `golden/` and `_bmad-output/` (fixtures, generators and the ticket store are inputs); `docs/spec/` (the normative spec, and `docs/spec/examples` is dump-checked by `golden`); `.github/workflows/` and `.github/pull_request_template.md`; non-Markdown files under `docs/`; the lockfile, `package.json`, and every root file that is not Markdown; and any path nobody has classified. The `checks` job still runs provenance over every inert change.

### Which steps defer for an inert pull request

* `golden`: install, fixture cache and fetch, `fixtures:check`, build, golden, closing, Pillow install, `oracle:check`, corpus dump check.
* `golden-bun`: install, fixture cache and fetch, `golden:bun` (with the Node, pnpm and Bun setup).
* `browser`: install, build, fixture fetch, Playwright install, `browser:test`, and the packaged VS Code web proofs, including the packaged curation journey (#4915).
* `desktop` (each leg): install, fixture fetch, build, `make-package`, `desktop:build`, measurement, inventory, artefact upload.
* `mobile`: Java and Android SDK setup, install, build, fixture fetch, package, APK build, KVM check, emulator proof, artefact upload.
* `script-dogfood`: install, build, and the five `tkr script` baseline comparisons.

Each of those jobs keeps its decision-report step, which always runs. `script-dogfood` no longer depends on `checks`, so a `checks` failure does not cause GitHub to skip `script-dogfood` — every job runs and reports its own result.

### Wording added to guardrails.md

G5 (Enforcement) and Rollout item 4 each gain one sentence stating this reading and pointing at this ADR. G5 rule 1 is unchanged: the required job still runs on every pull request.

## Amendment — VS Code editor lanes are advisory (2026-12-09)

Owner ruling: while the v1 creator focus is the browser editor, the VS Code editor proofs are
advisory. The `browser` job's `editor-vscode` and `editor-vscode-creator` legs and the `vscode-web`
job still run and report, but a failure no longer fails `gate`. `browser` remains a required
dependency because its `player`, `editor-web` and `closing` legs are required, and every other
required job is unchanged. This does not change G5: goldens, `editor-web`, `closing` and the player
stay required. Way out: re-gate per #4930 (browser-editor v1 scope closed, a stated date, or both
VS Code lanes green on `main` for a week with #4877 closed).

## Amendment — Option B (docs-only PRs defer `checks` and `unit`)

Approved by the owner (2026-11). Extends the classifier's effect: when every changed path is
inert (i.e. documentation only), `checks` defers all of its heavy steps (typecheck, lint,
licence, graph, fixtures, catalogue, command-docs, no-skips, make-package, mobile proof,
desktop measure, icons, install) and keeps only `provenance` (which is a no-op for these
paths but still runs, because G7 must see every diff), and `unit` defers entirely, so no
shard runs and no LCOV is produced. `gate` skips the LCOV merge and coverage threshold in
that case.

The "never skip a job" rule is untouched: every job still runs and reports `DEFER`. The
classifier's verdict is still the only thing that selects `run`. A path under `packages/`,
`tools/`, `stock/`, `golden/`, `docs/spec/` or `.github/workflows/` forces `run`, so a
change that merely *looks* like documentation but touches generated or workflow input
cannot arrive as inert.

## Amendment — Merge queue: reuse a proven tree (2026-12-14)

Owner direction (2026-12-14): merges go through GitHub's merge queue, and work that already passed is not repeated. A pull request's CI tests its merge with `main` as it was then; once the queue builds the commit to land, and once that commit is pushed to `main`, the same files are often tested again. A flaky lane in that repeat run (for example #5098) blocks the canary for no new information.

**The rule.** A tree that a successful CI run already tested is *proven*. When the files are identical, which git states exactly by the commit's tree hash, a later run defers its heavy steps the same way an inert pull request does, and says why:

```text
CI classifier [golden]: DEFER - nothing this job guards could have changed; proven: tree 3f2c… passed in CI run 4919… (pull_request #5102)
```

* **Recording.** After every required job succeeded and its own checks passed, `gate` uploads an artifact named `ci-proof-<tree sha>` as its last step. A run that fails anywhere before that records nothing.
* **A `merge_group` run** (the commit the queue will land) may reuse only **its own pull request's** run: event `pull_request`, the pull request named by the queue branch (`gh-readonly-queue/<base>/pr-<number>-<sha>`), from this repository (never a fork), workflow `.github/workflows/ci.yml`, completed with conclusion `success`, carrying a `ci-proof-` artifact for the identical tree. The lookup script is the queue base's copy (`tools/ci/ci-proof.mjs` at `merge_group.base_sha`), read and run the same way as the classifier.
* **A `push` to `main`** may reuse only the `merge_group` run for **the identical commit** (same `head_sha`), from this repository, completed with conclusion `success`, carrying the `ci-proof-` artifact for that tree. The script is the pushed commit's own copy, which is now `main`.
* **Anything else runs in full**: no matching proof, more than one pull request in the queue group (the tree then differs), `main` moved after the pull request's run, an expired artifact, a run that is not complete or not `success`, or any error from the API. A failed lookup is a stated `full:` verdict, not a classifier failure: running everything is always safe, so a GitHub API outage must not block merging.
* **`gate`** accepts a defer outside `pull_request` only for `merge_group` and `push`, only with a `proven:` reason, and only after it repeats the lookup itself and finds the same proof for the tree it checked out.

The jobs, their steps and what defers are unchanged; only the evidence that allows a defer is new. This is the same scheduling optimisation as the rest of this ADR, not a trust boundary: the proof was written by the pull request's own workflow run, which is exactly as trusted as the pull request being merged. Restricting reuse to the same pull request (or, for a push, the same commit) stops one branch's run from vouching for another's files.

**Repository setting (owner):** the merge queue is enabled in the default-branch ruleset that requires `gate`. CI listens for `merge_group`, so `gate` reports on queue commits.

### Consequences

* A prose-only pull request still starts every job but skips the installs, builds, replays and emulators. The saving is runner minutes, not job count.
* A classification mistake could hide a regression. Mitigations: a small positive list, a denylist that wins over the list, the base copy of the classifier, a full default, adversarial unit tests, the `gate` cross-check, and a printed reason a reviewer can audit.
* A green job no longer means its checks ran. The printed `DEFER` line, with the paths examined, is the evidence. `gate` still requires each required job to have run and succeeded.
* Every new input to a lane (a new directory a job reads) must be checked against the inert list; the list is positive, so a new path runs everything until someone decides otherwise.
* Any pull request that edits `.github/workflows/` or `tools/ci/` runs everything, and so does one whose base has no classifier. That is a scheduling rule, not a protection: the workflow file that a pull request runs is the pull request's own, so the real control over that path is the CODEOWNERS review described above.
* **Repository setting still outstanding:** CODEOWNERS only blocks a merge once the default-branch ruleset also requires review from code owners. That is a settings change, not a file change, and it needs a second reviewer who can approve — currently the owner is the only collaborator. Until it is enabled, a workflow edit merges on `gate` alone.

## Alternatives rejected

* **Design B: skip whole jobs** (a central `changes` job, job-level `if:`, a `gate` that accepts `skipped`). It contradicts G5's "merges are blocked if it fails or is skipped" and the rollout's "a skipped job cannot merge"; GitHub reports a conditionally skipped job as success, so it is easy to make `gate` pass vacuously; and a skipped job is indistinguishable from a broken one. Its only advantage was runner startup time.
* **Workflow-level `paths` filters.** A skipped workflow leaves required checks pending and the filter is not fail-closed.
* **Skipping `unit` or its shards.** The `gate` coverage merge and thresholds need every shard's report.
* **`pull_request_target` with a base-owned pre-check that then runs head content.** It hands secrets and a write token to untrusted code. A base-owned job may only read the base tree and post a status; nothing here needs that.
