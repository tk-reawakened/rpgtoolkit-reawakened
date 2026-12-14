# Contributing

Thanks for helping reawaken RPG Toolkit. This page gets you from a fresh clone to a pull request that can merge, and then keeps the detailed rules (clean-room, fixtures, golden files) below for reference.

The short version:

1. Read [AGENTS.md](AGENTS.md) and [docs/guardrails.md](docs/guardrails.md). Seven rules (G1 to G7) apply to every change, and CI checks them.
2. Set up, then run the first-run check below so you know your machine works.
3. Pick an issue from the [Project Board](https://github.com/orgs/tk-reawakened/projects/3) (look for `good first issue` or `help wanted`), and comment to claim it.
4. Work in your own git worktree, from the docs, with tests.
5. Run the checks, open a pull request with the template filled in, and get an independent review.

## What this project is

TK Reawakened is its own product. It is not RPG Toolkit v3.x and not v4, and its first release will be v1.0 ([ADR 0005](docs/adr/0005-independent-product-v1-and-native-format.md)). It plays and imports RPG Toolkit 3 games, and it is free to have its own native format when the old one gets in the way.

Toolkit 3.1 behaviour is a compatibility layer, not the model ([ADR 0009](docs/adr/0009-compatibility-layer-not-the-model.md)): the core is built on objects and forward design, and the legacy 3.1 names, commands and data shapes are aliases and adapters onto it. Reason: a design that copies the old limits would keep them. Do not describe the project as a Toolkit version in code, docs or pull requests.

### Build on the browser in the editor

**The editor is not the deterministic game runtime.** Let browser capabilities and suitable libraries drive its experience: use DOM/CSS, native controls, focus/accessibility facilities, pointer and pen input, canvas drawing and browser scheduling rather than recreating a platform to control them all. We own the product and its integration, not every mechanism underneath it. Host-appropriate behavior is welcome; consistent editing and save semantics matter more than identical UI behavior.

[ADR 0031](docs/adr/0031-owned-art-editor-with-permissive-reuse.md) records this owner direction and permission for suitable permissively licensed code, libraries and selective forks. It changes no licence/provenance, CSP, framework or host-I/O boundary; a preview claiming actual game output still uses the engine's composition rules. No component is selected by this direction.

## Ways to help

- **Report a bug or ask a question.** Open an issue at <https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues>. Say what you did, what you expected, what happened, and the exact commands and versions (`node -v`, `pnpm -v`). Never paste credentials or legacy source code.
- **Fix or extend the specification.** [docs/spec/](docs/spec/README.md) is the normative description of what Toolkit 3.1 does ([ADR 0007](docs/adr/0007-docs-spec-is-the-normative-specification.md)). A wrong or missing spec page is a documentation pull request, and it lands before the code that depends on it (G7).
- **Write code or tests.** Pick an issue from the [GitHub Project board](https://github.com/orgs/tk-reawakened/projects/3) or issues list (see "Pick and claim an issue").
- **Review.** Read someone else's pull request against the checklist in [.github/pull_request_template.md](.github/pull_request_template.md) and run its checks. See "Open the pull request, review and merge".

Code and contributions are licensed under the [MIT license](LICENSE).

## The rules

1. **Read [docs/guardrails.md](docs/guardrails.md).** Rules G1–G7 are binding and CI-enforced. Pull requests that break one are not merged unless an ADR approves an exception.
2. **Clean-room (G7).** Work only from `docs/`. Do not consult, copy or translate the legacy GPL-2 RPG Toolkit source. If a spec is unclear or wrong, open a docs PR first.
3. **Cite the spec.** Each behaviour PR names the `docs/spec/<path>#<anchor>` sections or capability IDs (T-xx) it implements. `docs/spec/` is the normative specification ([ADR 0007](docs/adr/0007-docs-spec-is-the-normative-specification.md)).
4. **Dependencies (G6).** Direct production dependencies must be rated Blue Oak Bronze or better. Transitive dependencies may use known non-copyleft licences outside Blue Oak when their terms permit our actual use and redistribution; copyleft, restricted, unknown and unlicensed terms remain blocked. Keep `THIRD_PARTY_NOTICES` complete.
5. **Architecture changes** go through an ADR in `docs/adr/`.
6. **Log rule exceptions.** If code or a test breaks an owner rule, add one row to [`tools/guardrails/exceptions.json`](tools/guardrails/exceptions.json): the exact file/test, a plain-language reason, and a resolution. For a measurable rule, include a hard budget. Use a labelled `enhancement` issue when the fix cannot be part of the current change; create that focused issue before merging, and link it back to the ledger location. A permanent exception needs an ADR; guard-rail exceptions also need the inline marker and approving ADR. Remove the row when the break is gone. The checks are warning-only during the initial observation period; they do not replace existing required gates.

Also see [docs/architecture-options.md](docs/architecture-options.md) and the [editor feature list](docs/editor-features.md) for background.

## Running RPGCode specs from a project

The Node-side `@tk-reawakened/script-spec` API exposes `runSpecProject(projectRoot, options)`.
It finds files ending in `.spec.prg` recursively, loads the bundled spec library,
and returns per-file cases, failures, skips, and `only` warnings. It runs each
selected case against a fresh board, party and variable set. Skips fail by
default; pass `{ strict: false }` to tolerate them. A focused case narrows the
entire project run. Failure reports include the project-relative file and
assertion line.
Includes resolve against the project's `Prg/` programs using the normal
case-insensitive path rules; spec files use Windows-1252 RPGCode source encoding.

Use `tkr script test ./game --name "combat > attack"` to run cases whose full
group-and-case name contains that exact, case-sensitive text. Choose
`--reporter spec` (the default), `--reporter junit`, or `--reporter json`;
`--json` is an alias for the JSON reporter. `--watch` runs once and reruns the
whole project when files change, so failures in untouched files stay visible.
For JUnit in watch mode, add `--out report.xml`; each run replaces that file
with a complete report, rather than concatenating XML documents. Press Ctrl-C
to stop; the exit status is the latest run's status. JavaScript
callers can pass `{ name: "attack" }` to `runSpecProject` or use
`watchSpecProject(root, options, onReport)` and close the returned watcher.

The matcher surface is [TOOL-5](docs/spec/engine/rpgcode-tooling.md#tool-5) as ruled:
`toEqual` compares element arrays (`name[index]`), dictionaries and lists
element by element with no number/string conversion; `toBe` is strict and
compares arrays and instances by identity; `toContain` searches strings, element
arrays and lists; `toBeCloseTo(expected, tolerance)` compares stored doubles and
its tolerance is required (one argument is the failure `callable.arity`); and
`toThrow()` sees an unhandled error raised in a nested call and consumes it. A
`describe`'s `beforeAll` runs once and each case of the group starts from the
snapshot taken after it ([group hooks](docs/spec/engine/rpgcode-tooling.md#tool-5-group-hooks));
a spec file that registers no case fails as `spec.no-cases`. `skip(name, body)` and
`only(name, body)` still mark cases, not groups, and the library is reached by
`#include` until the general package load path (PKG-7) is ruled. A package-root
test can call `executeProgram` on its manifest's startup program; the runner also
loads its matching first-party native commands. `specActor` and `specActorId`
expose the fixture's real selected actor for event tests.

A case can also use [test doubles and spies](docs/spec/engine/rpgcode-tooling.md#tool-5-doubles).
`specInput(tick, name, code, char, down)` presses (`down` 1) or releases (`down` 0)
a key at a later fixture tick; `specTicks(count)` lets `count` ticks pass for the
calling thread, and `specTicks(0)` returns the current tick; `specRng(list)`
supplies the RNG draws commands such as `random` take, and running out is an
error; `spyOn("random")` returns a handle whose calls
`expect(handle).toHaveBeenCalledWith({ "0": 6, length: 1 })` and
`toHaveBeenNthCalledWith(n, list)` check. A spy still runs the real command.
None of this carries from `beforeAll` or one case into another.

For RPGCode line coverage, pass `{ coverage: true }` to `runSpecProject` or
`runSpecFile`. The report then carries `coverage`: per project file, every
executable line and how many times it ran, including lines that never ran
([rules](docs/spec/engine/rpgcode-tooling.md#tool-5-coverage)).
`toLcov(report.coverage)` turns that into deterministic LCOV text for any
coverage viewer. The command line has no coverage flag, and this is separate
from `pnpm coverage`, which measures the engine's TypeScript. `pnpm script:dogfood`
runs each stock package's specs in strict mode and compares its report with the
reviewed baselines. Run `pnpm script:dogfood:record` deliberately to update them.

## RPGCode tools for game projects

The public packages and Action described here are being prepared for release;
their availability must be verified in the registries before relying on them.
With Node 24.21.0, install `@tk-reawakened/script-cli@1.0.0` or run:

```sh
npx --yes --package @tk-reawakened/script-cli@1.0.0 -- tkr script check ./game --json
npx --yes --package @tk-reawakened/script-cli@1.0.0 -- tkr script fmt --check ./game --json
npx --yes --package @tk-reawakened/script-cli@1.0.0 -- tkr script test ./game --json
```

`--json` writes one `tkr-script-result/1` object to stdout; diagnostics for people
go to stderr. Exit codes are 0 (success), 1 (findings), 2 (usage or configuration
error), and 3 (internal error). The fields and schema evolution policy are in
[TOOL-9](docs/spec/engine/rpgcode-tooling.md#tool-9).

To use the released Action in an author's GitHub Actions workflow, replace
`<release-commit>` with the full commit SHA of a reviewed release:

```yaml
steps:
  - uses: actions/checkout@v7
  - uses: actions/setup-node@v7
    with:
      node-version: 24.21.0
  - uses: tk-reawakened/rpgtoolkit-reawakened/.github/actions/script@<release-commit>
    with:
      version: '1.0.0'
      path: ./game
```

For another JavaScript test runner, install `@tk-reawakened/runner-harness@1.0.0`
and use its public entry point. For example, a Node test can drive a script
without a renderer:

```js
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createNullAudio, createScriptHost, runLog } from '@tk-reawakened/runner-harness';

test('my script runs', () => {
  const host = createScriptHost({ program: 'answer = 42\nend()\n', seed: 0 });
  const ticks = runLog(host, { schema: 1, ticks: 1, log: [] }, 1, createNullAudio());
  assert.equal(ticks.length, 1);
  assert.equal(host.state().vm.globals.answer, 42);
});
```

The packages' documented root exports follow semantic versioning: compatible
additions are minor releases and breaking removals or changes require a major
release. The result protocol has the explicit TOOL-9 compatibility policy above.
Internal files and unexported paths are not public API.

### Preparing a tooling release

`pnpm release:preflight` builds and packs the seven packages, installs them in
an isolated temporary directory, checks their licences, runs real CLI and Action
commands under Node and Bun, and validates the JSON against TOOL-9. It does not
publish. After publication, `pnpm release:preflight --published` installs exact
versions from the public npm registry with a separate home and cache and repeats
those checks. Both commands also test failure paths; they require network access.

The manual **Publish RPGCode tooling** workflow operates only on `main` after a
successful CI push run for the same commit. Configure and protect its `release`
environment and provide `NPM_TOKEN`, `VSCE_PAT`, and `OVSX_PAT`. Independently
confirm that the credentials can publish to the npm scope and the
`tk-reawakened` namespace in both extension registries, then confirm that in
the dispatch form. `vsce verify-pat` can succeed for a read-only Marketplace
role, and `npm whoami` proves identity, not scope write access; neither alone
proves publishing rights. The workflow also checks credentials, package and
bundle licences, and preflight. Never put secrets in a repository file.

Publishing can fail partway through: npm versions already present are skipped
only if their registry integrity matches the candidate tarball; a mismatch
stops the run. Extension uploads are not automatically skipped or overwritten.
If an upload fails after the other registry accepted it, inspect the published
version and VSIX; then select only the missing registry and confirm that the
existing registry matches when dispatching the workflow again. Never blindly
skip a mismatched version. Verify the Action in a separate fixture repository and
install and exercise the extension from both registries before closing #951.


## Set up

You need:

- **git**.
- **Node 24.21.0.** It is pinned in `.node-version`, and CI uses the same version. Use any version manager that reads `.node-version`, or install that version yourself.
- **pnpm 12.10.1.** It is pinned in `packageManager` in `package.json`. Run `corepack enable` and the right version is picked up.
- **Network access** for `pnpm fixtures:fetch` (the legacy sample games) and `pnpm audit --prod`.

Only some commands need more:

| Tool | Needed only for |
|---|---|
| Bun 1.4.2 (the version CI pins) | `pnpm golden:bun`, which replays the golden and closing suites under Bun against the committed output (Node is covered by `pnpm golden` and `pnpm closing`) |
| Python 3 with Pillow | `pnpm oracle:check`, which compares against the independent reference renderer; use the virtual environment below |
| uv | the BMad scripts that `bmad setup` installs under `_bmad/` (the ticket resolver is `_bmad/method/scripts/tickets.py`) and the `bmad-ticket` tool (see "Pick and claim a ticket") |
| GitHub CLI (`gh`) | optional: opening and checking pull requests from a terminal |

### First run on a clean clone

```sh
git clone https://github.com/tk-reawakened/rpgtoolkit-reawakened.git
cd rpgtoolkit-reawakened
corepack enable
pnpm install --frozen-lockfile   # install from the committed lockfile
pnpm build                       # tsc -b
pnpm dump docs/spec/examples     # parse the small example game in the spec and print one line per file
```

`pnpm dump` needs no sample games, because the example game ships inside `docs/spec/examples/`. A working setup prints one line per file, which starts like this (the `skipped` lines are normal: they name files that have no readable legacy format):

```text
README.md  skipped  unrecognised extension: no legacy data format here is read under this extension
files/example_game.tpk  skipped  unrecognised extension: no legacy data format here is read under this extension
files/flower.gph  single-tile  single tile 2.0, detail 1, 32×32, 1024 pixels  digest=9131ae96648d8338
```

Then run one test file, so you know the test loop works:

```sh
node --test packages/core/test/fmath.test.ts   # prints "pass 20", "fail 0" at the end
```

If those work, your setup is fine. Real fixtures and the full gates come later (see "Commands").

### Optional Python tools

For `pnpm oracle:check`, install Pillow in a virtual environment rather than changing your system Python. Keep the environment outside the checkout so it cannot accidentally enter a commit:

```sh
python3 -m venv "$HOME/.venvs/tkr-tools"
. "$HOME/.venvs/tkr-tools/bin/activate"
python -m pip install Pillow
pnpm oracle:check
deactivate
```

While the environment is active, `pnpm oracle:check` finds its `python3` through `PATH`. On Windows, activate the environment with its `Scripts/Activate.ps1` instead. The other shell examples on this page use a POSIX shell, such as Bash or Git Bash.

### Run CI locally with wrkflw

Use the checked-out CI workflow to run a job in Linux without maintaining a second
copy of its dependency versions or commands. This is an early check, not a substitute
for GitHub's required gate. Start with the affected job rather than the whole matrix.

Install [wrkflw](https://github.com/bahdotsh/wrkflw) and Docker or Podman. The initial
project pilot used wrkflw 0.9.0 and Podman 6.2.1. On macOS, for example:

```sh
brew install wrkflw podman
podman machine init --memory 6144 --cpus 4   # only if you have no machine yet
podman machine start
wrkflw doctor
```

Do not run `machine init` again for an existing VM. Size it for the available host
memory; 6 GiB is the pilot configuration, not a guarantee every job will fit.

```sh
node tools/ci/local.mjs changes --fresh       # small first-run check
node tools/ci/local.mjs editor-web --plan     # inspect selected steps without running
node tools/ci/local.mjs editor-web            # browser lane, retaining installed dependencies
node tools/ci/local.mjs editor-vscode --fresh # use an empty workspace for this run
node tools/ci/local.mjs checks --runtime=docker
```

`pnpm ci:local` is the same launcher. Node itself is needed to launch it, but a host
dependency install is not. Jobs are selected from `ci.yml`; browser lane names come
from its matrix. The launcher writes only a generated workflow under `.cache/wrkflw/`,
narrows the browser matrix when requested, and leaves the tracked workflow unchanged.
It simulates a push to main so the classifier runs in full, not a particular PR's
diff classification. It runs one job at a time and refuses a second launcher in the
same checkout. Avoid simultaneous browser runs in other checkouts too.

By default wrkflw retains each job's workspace, including dependencies and build
outputs, under its user cache directory. A stable generated filename keeps that
cache reusable within this checkout. `--fresh` uses an empty temporary workspace
without removing the retained one; container images and other caches are separate.
Never use `--reuse-results` when investigating flakes: a previous pass is not
another test attempt.
`wrkflw clean` removes idle retained workspaces across repositories, not just this
checkout. Check its help before cleaning. Do not prune images or shared caches
while another run uses them. No pre-push hook is installed.
After interrupting a Podman run, check `podman ps` before retrying. wrkflw 0.9.0
can leave its job container running; stop only the container from that run.

Read the final JSON verdict and warnings, not just the exit code. In the 0.9.0 pilot,
wrkflw skipped `actions/setup-node` in the Playwright job container and ignored
`container.options` (`--ipc=host`). The image already contained Node 24.21.0, but
that coincidence must be rechecked whenever versions change. Apple Silicon runs
ARM64 Linux rather than GitHub's x86-64, and the local VM may have less memory.
For non-container jobs, wrkflw 0.9.0 maps `ubuntu-24.04` to `ubuntu:latest`, not
GitHub's Ubuntu 24.04 runner image. The `golden` job is excluded because its
system-Python Pillow install is incompatible with that fallback.
Windows/macOS desktop proofs and the mobile emulator are not offered by this launcher.
A partial or unverified pass leaves those differences unproved; it must not clear
a failing GitHub check. Keep failure logs and the exact revision when filing a bug.

## Where things are

These packages exist today (`packages/`):

| Package | What it holds |
|---|---|
| `core` | The deterministic engine: file-format readers and writers, the RPGCode script VM, the reference rasteriser, deterministic maths (`fmath`), saves, input, audio rules. It touches no DOM, Node, I/O or timers (G2, G3). |
| `synth` | Audio synthesis: MIDI and PCM playback, mixer and voice pool. |
| `plugin-tk2-compat` | The Toolkit 2 compatibility command pack for RPGCode (deterministic adapters only). |
| `runner-harness` | Shared headless runner logic: the scripted driver, golden, closing and corpus jobs. |
| `runner-headless` | The Node/Bun command line (`golden`, `closing`, `corpus`, `dump`); `pnpm golden`, `pnpm closing` and `pnpm dump` call it. |
| `render-webgl2` | The WebGL2 draw-list replayer: turns a draw list into pixels on a canvas (G4). |
| `runner-web` | The browser/web runner: boots a game folder or package and presents frames; the desktop wrapper runs the same build, and a mobile wrapper is planned. |
| `runner-desktop` | The desktop player: the Electron shell (`app://`) around the `runner-web` build, with a package asset source and save storage. See "Run the desktop player" below. |
| `lsp` | The transport-free RPGCode language server (diagnostics, hover, completion, definition, outline). Host transports live outside this package. |
| `script-spec` | Shared RPGCode tooling contracts: program, project and runner types used by the language server and script tools. |
| `script-tools` | RPGCode analysis, indexing, formatting, diagnostics and quick-fixes used by the language server and stand-alone checks. |
| `native-data` | The pure rules of the native document checker and rename planner: stamp reading, plugin-block envelope validation, version grammar, extension registry, ASCII ID folding, IDs that include the extension, reference renames over documents already in memory, and the native animation clip reader, writer and in-place edit ([native data contracts](docs/spec/formats/native-contracts.md#checker)). It reads no file and depends on no other workspace package. |
| `native-data-cli` | The file walk and the `tkr-native-check` command around `native-data`: it reads native documents in a folder, reports stamp, identity, extension and plugin-block problems, and never writes. |
| `native-data-import` | The legacy `.anm` to native animation clip importer (`importAnimation`): it takes the core decoder's model and returns a clip model, and reads no file. It depends on `core` and `native-data`, so the checker's `native-data` stays free of other workspace packages. |
| `native-data-rename` | The `tkr-native-rename` command and the file-system executor of a rename plan (`applyPlan`, `checkApplicable`): it moves native documents and rewrites configured references in one step, or changes nothing. Opaque `pluginData` blocks move with their document and are never traversed or rewritten ([rename](docs/spec/formats/native-contracts.md#rename)). It lives outside `native-data-cli` so the checker's package keeps its promise that it never writes. |
| `platform-services` | The host door of the editor ([AD-20](_bmad-output/initiative-rpgtoolkit-reawakened/architecture-rpgtoolkit-reawakened/architecture-rpgtoolkit-reawakened.md)) as types: `fs`, `project`, `settings`, `document`, `capabilities` and `PlatformError`; its `./testing` entry is a working in-memory double for tests. It imports no other workspace package, no DOM and no Node (G2). |
| `editor-model` | DOM-free editor documents and shared workspaces: document identities, command stacks, dirty/save/restore rules, history and checkpoint groups. Host I/O goes through `platform-services`; document kinds are registered in the shared model rather than owned by a host. |
| `editor-ui` | Shared Preact/TSX views and workbench for game settings, programs and registered asset documents, handed to a host as `mount(el, ctx) -> { dispose }`. Views use `editor-model` and `platform-services`, not `host-*` imports; the graph check enforces that boundary. |

Outside `packages/`: `docs/` (spec, ADRs, guard-rails), `tools/` (the checks and generators CI runs), `golden/` (committed reference output), `fixtures/` (fetched sample games, never committed), `media/`, and `_bmad-output/` (tickets and plans, see below).

The editor packages (`platform-services`, `editor-model` and `editor-ui`), browser and VS Code hosts (`host-web` and `host-vscode`), and VS Code extension (`extensions/editor`) exist; the settings tracer runs in both browser and VS Code.

> **Release host scope (2026-12-09).** The browser workbench is the go-live editor host; the VS Code host and extension are post-go-live Phase 2 ([ADR 0049](docs/adr/0049-browser-editor-is-the-go-live-host.md)). The VS Code code and proofs below remain for Phase 2 but are not go-live gates. See [the editor ecosystem current state](docs/editor-ecosystem/current-state.md) for details and the exact browser and VS Code launch steps. The debug server is planned and does not exist in this repository yet. The language server exists as `packages/lsp`. The web and desktop runners do exist (`runner-web`, `runner-desktop`), but a fully interactive player loop is not yet demonstrated: the last recorded desktop run, before E-02, measured the game off-screen and showed only the title screen; no post-E-02 desktop run is recorded. The dependency direction every package must follow is in G2.

## Pick and claim an issue

All tasks and contributor opportunities go through **GitHub Issues** and the **[RPG Toolkit Reawakened Roadmap & Tasks Project Board](https://github.com/orgs/tk-reawakened/projects/3)**.

### Finding work to do

1. Check the [Project Board](https://github.com/orgs/tk-reawakened/projects/3) for cards in **Ready for Dev** or **Backlog**.
2. Check the [Issues tab](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues) filtered by [`good first issue`](https://github.com/tk-reawakened/rpgtoolkit-reawakened/labels/good%20first%20issue) or [`help wanted`](https://github.com/tk-reawakened/rpgtoolkit-reawakened/labels/help%20wanted) for tasks scoped for newcomers.
3. Each issue describes the goal, key files, spec citations (`docs/spec/...#anchor`), acceptance criteria, and clean-room requirements (G7).

### Claiming an issue

Before starting work on an issue:

1. Check that nobody is already working on it (check the issue assignees, comments, and open pull requests: `gh pr list`).
2. Leave a comment on the issue saying you would like to take it so others know it is claimed.
3. Work in your own git worktree (see "Work in a worktree" below).
4. Name branches `<type>/<issue-or-ticket-id>-<short-name>` (e.g. `feat/19-5-class-dictionaries`, `fix/42-string-escape`).
5. Link the issue in your pull request description using GitHub syntax (`Fixes #<number>` or `Closes #<number>`). The board's workflows then move the card to `in-review` when the pull request is linked and to `done` when it merges. New issues are added to the board as `draft` automatically.

If no existing issue covers what you want to build or fix, open a new issue using one of the templates ([Bug Report](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/new?template=bug_report.yml), [Implementation Task](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/new?template=task.yml), or [Feature Request](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/new?template=feature_request.yml)).

### Planning background (BMAD)

Project maintainers plan large epics, architecture spikes, and initiative roadmaps using BMAD in `_bmad-output/initiative-rpgtoolkit-reawakened/`. Those epics and stories are exported into GitHub Issues and mapped to the Project Board.

Contributors never need to install or run BMAD tooling—all task acceptance criteria and spec references are included directly in the GitHub Issue. If you are a maintainer or working on the initiative planning spine directly, see [initiative-rpgtoolkit-reawakened.md](_bmad-output/initiative-rpgtoolkit-reawakened/initiative-rpgtoolkit-reawakened.md) and `_bmad-output/`.

The scripts under `_bmad/scripts/` and `_bmad/<module>/scripts/` are the stock BMad distribution, written by `bmad setup` from the installed skills and never edited by hand; a hand edit is overwritten by the next setup. Project-specific tests and tools live outside `_bmad/` (for example `tools/bmad-tickets/`), because setup also removes anything it does not own from those folders. To refresh them run `uv run --no-cache <skills>/bmad/scripts/setup.py --project-root . --skill <skills>/bmad --root <skills> --status`, then the same command without `--status`.

For a GitHub issue, use the project-owned `tkr-issue-preflight` skill before handing work to BMad. Stock BMad does not read issue IDs stored only in `tickets.toml`; the preflight resolves the ID and checks the ticket and plan against stock without changing either:

```sh
uv run .agents/skills/tkr-issue-preflight/scripts/resolve_issue.py "#942" --project-root . --check-stock
```

Follow its scoped handoff if there is no active initiative. If it reports `not_found`, verify the GitHub issue, reconcile any plan mentions, create a BMAD ticket linked to that existing issue, and rerun preflight. The resolver itself does not write. Duplicate, conflicting, or malformed identities remain blocking errors.

To publish a planned epic, make `_bmad-output/initiative-rpgtoolkit-reawakened/tickets.toml` and the epic folder's `tickets.toml` authoritative first, then run:

```sh
python3 tools/migrate-tickets-to-github.py --epic epic-slug
python3 tools/create-epic-on-github.py epic-slug
```

The first command mirrors story issues and their tracker IDs. The second creates or syncs the `[Epic N]` parent, writes its `tracker_id` to the initiative index, adds it to Project 3, and links all published story issues as native sub-issues. It also syncs parent/story statuses from BMAD ticket metadata. Use `--dry-run` on either command to preview the planned actions.

If the parent already exists, put its issue number in the initiative index's `tracker_id` before running the second command. The script refuses to create a duplicate with the same title; recording the existing number lets it reuse that parent and repair missing links.

After syncing, check that the parent belongs to the roadmap and that its published stories are linked:

```sh
PARENT=1883 # replace with the parent issue number
gh issue view "$PARENT" --json projectItems
gh api "repos/tk-reawakened/rpgtoolkit-reawakened/issues/$PARENT/sub_issues" --paginate
```

Compare the returned project and sub-issues with the epic's `tickets.toml`; a successful dry run previews actions but does not verify or change GitHub.

## Doing the work

1. **Docs first.** If the spec is wrong or silent, fix it in its own commit first (G7). Then write the code from the spec.
2. **Respect the model boundaries.** Dependencies flow `core ← synth ← runners ← hosts`. Keep `core` free of DOM, Node, I/O, timers, `Math.random`, `Date` and unlisted `Math` functions (G2, G3). `pnpm lint` and `pnpm graph` check this. A legacy 3.1 name is an alias onto the object model, not the model itself.
3. **Test behaviour.** Test what the engine does (state, draw lists, hashes, diagnostics), not how a function is written. Put tests in `packages/<name>/test/` as `*.test.ts`. Never add a skipped test to dodge a failure: `pnpm test:strict` fails on any skip.
4. **Keep tests fast and bounded.** Ordinary unit tests should finish in under 1 second individually. Run each new test by itself and inspect its reported duration. If it exceeds 1 second, profile and reduce setup, repeated rendering, or simulated ticks; if it still needs the time, explain why in the test or pull request. For deterministic behavior that is a pure function of inputs and tick, assert representative boundary ticks directly instead of replaying every intervening tick. Keep full-engine tests to the smallest scenario that proves a cross-layer contract. Use short authored fixtures, bound loops, and avoid sleeps or wall-clock timing.
5. **Golden files are a record, not a convenience.** A golden is committed output that the suite compares against (G5). `pnpm golden:record`, `pnpm closing:record`, `pnpm dump:record`, `pnpm dump:record:examples` and `pnpm fixtures:author` rewrite them; run one only on purpose, never in CI and never as a side effect, and explain every changed golden in the pull request. If a golden changes and you cannot say why the new output is correct, the code is wrong, not the golden.
6. **Help text.** Command and help descriptions first say what the command does in plain terms for someone making a game, then describe it exactly (units, ticks, order, whether the script waits). See the working notes in [AGENTS.md](AGENTS.md).

### Prove that evidence tests can fail

A passing test is evidence only if it detects the behavior it claims to cover. For **each new evidence test**, name the claim and make a temporary, targeted change that removes or breaks that behavior; run that test and verify it fails for the claimed reason. Restore the change, rebuild any consumed generated or bundled code, and rerun the same test successfully. Record the mutation, commands and both outcomes in the pull request. A compile error, unrelated failure or stale build is not a successful negative proof. If a perturbation cannot be run, record the blocker and leave the evidence requirement unmet; do not claim the test proves that behavior or merge on that evidence.

When a change compares old and new behavior, keep an explicit old-behavior reference independent of the new implementation and protect it from drifting with the new projection. Preserve any experiment that is the only proof as a committed, repeatable test or tool; a scratch diff or PR-body transcript alone is not durable evidence. Prefer a reachable real-path scenario to an impossible injected state, and state precisely what it does and does not prove.

## Work in a worktree

Do each piece of work in its own git worktree (a second folder checked out from the same repository). Reason: several people or agents can then work at once without overwriting each other's files, and the checkout you cloned stays exactly as it was.

Run this from any checkout of the repository, on any branch. It does not switch branches or touch files in the checkout you run it from:

```sh
git fetch origin
git worktree list                                        # see what others have open
git worktree add -b <type>/<ticket>-<short-name> ../rpgtoolkit-reawakened.worktrees/<short-name> origin/main
cd ../rpgtoolkit-reawakened.worktrees/<short-name>
pnpm install --frozen-lockfile   # dependencies link from the shared pnpm store
pnpm fixtures:fetch              # only when you need the sample games (see "Commands")
```

A new worktree starts without the files git ignores. That is why it needs `pnpm install` (for `node_modules/`) and, when you need them, `pnpm fixtures:fetch` (for the sample games under `fixtures/`). You do not need to copy any personal configuration: the ticket tool works when you give it the initiative folder, as shown above. (Worktrees under the repository's own `.worktrees/` folder also work; git ignores that folder.)

Work only in your own worktree. Never edit, reset, stash or switch branches in someone else's checkout or worktree.

## Commands

Run them from the repository root, in this order, before you open a pull request. The CI job each one runs in is in brackets. Docs-only change? Run at least `pnpm provenance` and `pnpm lint`, and `pnpm catalogue:check` and `pnpm command-docs:check` when you touched command documentation or the catalogue.

```sh
pnpm install --frozen-lockfile   # install from the committed lockfile
pnpm build                       # tsc -b: a quick incremental build
pnpm typecheck                   # tsc -b, then each package's tsconfig.test.json [checks]
pnpm lint                        # the core dependency check, then ESLint [checks]
pnpm test                        # tsc -b, then node --test; sample-game cases skip without fixtures
pnpm fixtures:fetch              # fetch the legacy sample games (network, cached)
pnpm fixtures:check              # fail if anything under fixtures/ is tracked [golden]
pnpm test:strict                 # as `test`, but any skipped test fails; needs fixtures:fetch [unit]
pnpm golden                      # the headless golden suite (G5) [golden]
pnpm closing                     # boot every fetched sample game through the real engine; needs fixtures:fetch [golden]
pnpm dump:check                  # compare the dump of the sample games and the spec examples with the committed digests; needs fixtures:fetch [golden]
pnpm oracle:check                # independent-reference drift checks; needs python3 with Pillow [golden]
pnpm graph:test && pnpm graph    # the dependency-edge tool's tests, then the check (G2, G4) [checks]
pnpm licence:test && pnpm licence  # the licence tool's tests, then the licence gate (G6) [checks]
pnpm audit --prod                # dependency vulnerability audit (network) [checks]
pnpm provenance:test && pnpm provenance  # the scan's tests, then the clean-room provenance scan (G7) [checks]
pnpm fixtures:test               # the fixture tools' own tests [checks]
pnpm catalogue:check             # the generated catalogue stubs match the catalogue [checks]
pnpm command-docs:test && pnpm command-docs:check  # command documentation tool tests, then the check [checks]
pnpm no-skips:test               # the no-skips guard's own tests [checks]
node tools/guardrails/check-exceptions.mjs  # validate the exception ledger and guard-rail marker links [unit]
pnpm icons:test                  # the icon builder's own tests [checks]
pnpm editor-ui-toolchain:test && pnpm editor-ui-toolchain:check  # the Preact/TSX toolchain's tests (JSX options, .tsx in lint, graph and the DOM shim), then the check that no editor bundle contains `eval(` or `new Function` (ADR 0025) [checks]
pnpm golden:bun                  # replay the golden and closing suites under Bun against the committed output; needs Bun and fixtures:fetch [golden-bun]
```

CI unit shards have a 30-minute job limit: more than three times the longest
observed 9m13s shard. A timed-out shard fails the required gate. Coverage runs
also print execution-ordered test starts and finishes to stderr to help locate
unfinished work; the limit does not itself fix a stalled test.

Other commands:

```sh
pnpm dump <path>                 # parse a legacy project and print it (see "The dump tool" below), e.g. `pnpm dump fixtures/legacy/demo` after fixtures:fetch
pnpm corpus                      # run every fetched sample program headlessly (needs fixtures:fetch)
pnpm fixtures:author             # rewrite the authored fixtures (deliberate, see "Committed fixtures")
pnpm fixtures:author:check       # fail if those committed fixtures drift from the generator, or an oracle imports core
pnpm audio-protocol:check        # the audio protocol fixtures match their generator
pnpm catalogue:generate          # rewrite the catalogue stubs (deliberate); `font:generate` and `font:check` do the same for the project font
pnpm icons                       # rebuild media/icons from media/tkr.png (the logo's icon set)
pnpm graph:write                 # dev aid: write the dependency-graph inputs; CI never runs it
```

`pnpm license` and `pnpm license:test` are aliases of `licence` and `licence:test`. The `*:test` scripts are the tool self-tests that CI also runs, so run them when you touch `tools/`.

The editor's Preact and TSX toolchain ([ADR 0025](docs/adr/0025-editor-ui-framework-preact-tsx.md)) is set up before the `editor-ui` package exists. `tsconfig.editor-ui.json` holds the JSX options (`react-jsx` with `preact` as the import source) and the DOM lib, and an editor-style project extends it; `tsconfig.base.json`, which `core` extends, has neither. esbuild gets the matching options from `tools/browser/bundle-options.mjs`, which `tools/browser/build.mjs` spreads into every bundle, and a test fails if the two drift. `tools/editor-ui-toolchain/` holds a small `.tsx` fixture that `tsc -b` checks and the tests bundle and render under `@happy-dom/global-registrator` (dev-only, never shipped); a `.tsx` test that needs a DOM follows `tools/editor-ui-toolchain/test/dom-shim.test.mjs`. `pnpm editor-ui-toolchain:check` scans the fixture bundle, and `apps/editor-ui/**/*.js` once the editor builds there, for `eval(` and `new Function`. The browser lane's `tools/browser/tests/editor-ui-csp.spec.ts` runs the fixture under the strict policy `default-src 'none'; script-src 'self'; style-src 'self'` and counts CSP violations. `preact` is a production dependency of `packages/editor-ui`; the root keeps the same exact version as a dev-only dependency, because the fixture under `tools/` is not a package, and a toolchain test fails if the two differ. A view test for `editor-ui` needs no bundling: `packages/editor-ui/test/settings-view.test.ts` imports the built package under the DOM shim (run `pnpm build` first).

`pnpm golden:record` rewrites the golden and is the only writer of it. Never run it in CI. A golden change is a reviewed behaviour change (G5), so explain it in the pull request.

`pnpm closing` boots all eight fetched sample games through the real engine and compares their frames, hashes and diagnostics with the baselines committed under `golden/regression/` (it needs `fixtures:fetch`, runs in the `golden` job and again under Bun in `golden-bun`, and takes about a minute). `pnpm closing:record` rewrites those baselines and the closing rows of `golden/ledger.json`; like `golden:record` it is a deliberate act and never runs in CI. The scripted run and each game's expected outcome live in `golden/closing/plan.json`; a Toolkit 2 game that cannot boot yet is listed there as an expected failure with its epic and reason, and fails the suite as soon as it starts to boot, so the entry is removed on purpose.

### Run the desktop player

The desktop player (`runner-desktop`) is an Electron shell over the `runner-web` build. Build it, package a game, then either measure it or launch the window.

```sh
pnpm fixtures:fetch                                             # the sample games, once
pnpm make-package fixtures/legacy/demo --closing-plan golden/closing/plan.json \
  --game demo --out fixtures/packages/demo.tpk --title Demo      # one .tpk package + descriptor
pnpm desktop:build                                              # dist/main.js, dist/preload.js, apps/desktop/player-desktop.js
pnpm desktop:measure                                           # run the closing-path measurement, print report, quit
```

The current expected `demo` closing-baseline fields at tick 120 are `"stateHash": "ce528fd5b323787f"` and `"drawHash": "225e1b4a09cd7330"` with **147 commands** (read them from `golden/regression/closing.json`, which is the only source; earlier issues #1154 and #1153 moved the presented screen and its draw list out of the state hash, and later re-records moved them again). This is the committed closing-suite reference, not evidence of a post-E-02 desktop run. The recorded macOS desktop report predates E-02 and printed `"error": null`, with the previous state hash, draw hash `"9a40be8a0b5ca816"` and frame worst 0; that earlier state hash is retained as historical and superseded for current parity. No post-E-02 `desktop:measure` result is recorded here. The command builds the package for you if you leave `--package` off. Point it at a package you built yourself with `pnpm desktop:measure --package path/to/your.tpk`.

The recorded pre-E-02 launch titled its window with the previous state hash; this is historical output, not a post-E-02 title or desktop-pass claim.

```sh
pnpm desktop:run --game fixtures/packages/demo.tpk
```

`pnpm desktop:run` builds the `demo` package when `--game` is absent and passes the player's other flags through unchanged — `--serve <dir>` is the directory pages and data are served from, `--game <file.tpk>` is the game to open, `--page <path>` is the player page, and `--report <file>` is for the measurement harness. Closing the window quits the player on every platform, including macOS, and the command exits with it. On Linux a headless machine runs the measurement with `xvfb-run -a pnpm desktop:measure`.

The required `browser` CI matrix runs the browser player, standalone web editor and cross-host closing suite on separate runners; it no longer runs the VS Code editor legs (owner direction, 2026-12-11; re-enable per #4930). The standalone editor lane also exercises the installed editor PWA. The separate `vscode-web` job has been removed from CI.

Under [ADR 0049](docs/adr/0049-browser-editor-is-the-go-live-host.md), the VS Code editor lanes and `vscode-web` are out of the go-live set (28.22, #4939) and are not run in CI.

To try the browser editor or player while you change them, run `pnpm browser:dev`: it rebuilds both on every change and reloads open pages ([details](docs/editor-ecosystem/current-state.md)).

After `pnpm build`, run `TKR_BROWSER_SUITE=editor-web pnpm browser:test` for the standalone editor, or fetch the sample fixtures with `pnpm fixtures:fetch` and run `TKR_BROWSER_SUITE=player pnpm browser:test` for the player. Leave `TKR_BROWSER_SUITE` unset to run both. Fetch the same fixtures before running `pnpm closing:suite` for the Node, Chromium, and Electron comparison.

For a focused local overlay check, run `pnpm browser:test tools/browser/tests/debug-overlays.spec.ts --workers=1`. Its desktop cases wait for an actual loaded board, fail immediately on a published startup error, and use paced, bounded readiness slices. On boot failure, `desktop-boot-state.json` and, when a window is available, `desktop-boot-window.png` are written under that case's `test-results/` directory for the CI artifact. Inspect the recorded renderer state and bounded process/page events before retrying a failed boot; these diagnostics do not identify or fix a startup cause by themselves.

The desktop tools serialize their own lazy Electron downloads, so concurrent tool launches do not extract over one another. A separate package-manager installer does not use the tools' lock: make sure it has finished before starting the tools, even if `pnpm install` has already returned. If a tool is forcibly killed during installation, it can leave `.tkr-electron-install.lock` inside the Electron package directory. After confirming no tool installer is still running, remove that directory if a later launch reports a lock timeout. The last recorded pre-E-02 launch drew the board off-screen. The live interactive loop and a post-E-02 visible desktop run remain unverified. The user-facing version of these steps is [docs/playing-the-desktop-player.md](docs/playing-the-desktop-player.md).

`pnpm closing:suite` is the epic's closing check: the headless closing suite, the same suite in headless Chromium, and
the same suite inside the built desktop player, each compared with `golden/regression/closing.json`, plus the demo opened
from its `.tpk` in both page hosts. Run it before a PR that touches a runner, the core loop or the closing baselines.

### Run the Android proof

The mobile proof drives the built Capacitor APK on a booted Android device or emulator. It uses Playwright's experimental [Android device and WebView API](https://playwright.dev/docs/api/class-android), rather than a manually forwarded debugging port. It still checks the rendered title and screenshots, trusted canvas touch, rotation, and host-blob presence after force-stop and relaunch; blob presence is not a claim that game state was restored.

Build the debug APK the way the required `mobile-build` job does: `pnpm mobile:build` prepares the web assets,
`npx cap add android` and `npx cap sync android` generate the (gitignored) project, then, from
`packages/runner-mobile/android`, `node ../../../tools/mobile/gradle-build.mjs` assembles it. The wrapper passes Gradle's
internal retry budget, runs every attempt with `--info` so Gradle's own retries and status codes are visible, retries a
429, 5xx, timeout or reset — and Gradle's ambiguous post-retry `Could not find …` / `Searched in…` output — with 10 s
and 30 s backoff, and fails if a “successful” build produced no non-empty `app/build/outputs/apk/debug/app-debug.apk`.
A stated `Received status code 404` (or another 40x), a checksum/signature mismatch or a compile error is permanent and
never retried. The APK and `artifacts/mobile-build/attempts.json` are uploaded; the APK build is required, while the
emulator proof downloads that APK and stays advisory. The emulator step writes `artifacts/mobile-proof/started.json`
before it runs the proof, and a required `mobile-proof-present` job then checks that a started lane reported a verdict:
a failed proof is allowed, a started lane with no readings fails, and a lane that never started is annotated rather than
failed so emulator infrastructure cannot gate every pull request.

Start an Android 16 (API 36) emulator and make sure `adb` can see it. Install the Playwright Android driver with
`pnpm exec playwright install android`, then run `pnpm mobile:proof`. The Android API uses the default driver-install
behavior; do not pass `omitDriverInstall`. With multiple devices, set `ANDROID_SERIAL` to the intended device. The proof
resolves the serial through `adb`, uses that same device for Playwright and all later `adb` commands, records the actual
Android version and ABI, and disconnects other enumerated devices.

For a non-default ADB server, Playwright uses the same `ANDROID_ADB_SERVER_ADDRESS` and `ANDROID_ADB_SERVER_PORT` as `adb`. A TCP `ADB_SERVER_SOCKET` takes precedence; non-TCP sockets are not supported by Playwright's Android API and fail explicitly. `ADB_SERVER_PORT` alone does not select a server for `adb`.

Attachment retains the three-minute startup deadline and records process and logcat observations in `artifacts/mobile-proof/`. A timed-out, uncancellable Playwright page attachment fails without starting another overlapping attach; ordinary connection failures can retry. Failure evidence and the screenshot deadline remain in effect.

### The loop while you work

```sh
pnpm build                                                  # rebuild what changed
node --test packages/core/test/<file>.test.ts               # one test file
node --test --test-name-pattern="<words>" packages/core/test/<file>.test.ts   # tests whose name matches
pnpm test                                                   # all package tests
```

Use `pnpm test:affected` for local feedback: it compares against the merge base with `origin/main` and includes committed, staged, unstaged, deleted, renamed and untracked changes. Pass `--base <ref>` to choose another base. It builds first, then runs changed packages and their downstream dependents through the no-skips guard. Core, shared configuration, tooling, fixtures, and unknown paths select all package tests. If Git or dependency information cannot be trusted, it explains why and selects all tests. An empty change set or selection with no test files exits successfully without running tests. CI continues to run the full suite.

Run `pnpm build` first because packages import each other's built output. Only `synth` has per-package `build`, `typecheck`, `lint` and `test` scripts. `core`, `plugin-tk2-compat`, `runner-harness` and `runner-headless` expose `typecheck:tests` only; their runtime tests run through the root `pnpm test`. `pnpm test:strict` checks runtime tests and skips, not test-source types; `pnpm typecheck` compiles test sources, including compile-time contract fixtures such as `packages/core/test/contracts.types.ts`. Some runtime tests skip sample-game cases until you run `pnpm fixtures:fetch`; run `pnpm test:strict` before you push so that none of them silently skip.

## Open the pull request, review and merge

1. Push your branch and open a pull request **against `tk-reawakened/rpgtoolkit-reawakened:main`**. Collaborators with write access can use `git push -u origin <branch>`; everyone else should use [a fork](#contribute-through-a-fork). Fill in [the template](.github/pull_request_template.md): the guard-rail checklist, the spec sections you implement, and any golden changes with the reason.
2. **CI.** [.github/workflows/ci.yml](.github/workflows/ci.yml) runs `changes` (the change classifier, below), `checks` (typecheck, lint, licence, provenance, dependency graph, catalogue, command-docs, and tool self-tests), `unit` (an eight-shard matrix that fetches the sample games and runs each shard once under the no-skips guard with V8 coverage), `golden`, `script-dogfood`, `golden-bun`, `browser` and `desktop` (Linux, macOS and Windows) on every pull request. The `gate` requires those jobs, merges the shard LCOV reports into `coverage/lcov.info`, and enforces the repository line and branch coverage thresholds. The Android emulator proof (`mobile`) runs independently and publishes its evidence. Mobile results are advisory while mobile work is paused (#1935). This policy also applies to any iOS CI lane added during that period.
3. **Green before merge.** The repository ruleset requires the single `gate` check. A failed, skipped, or cancelled job listed in its `needs` blocks the merge. The VS Code editor lanes are not run in CI (owner direction 2026-12-11), so they cannot block a merge; the player, editor-web, closing, golden, desktop, mobile, unit and checks lanes stay required. No job is ever skipped: see "What CI does for a prose-only change" below. Every change goes through a reviewed pull request; never push changes straight to `main`.
4. **Independent review.** Someone other than the author reviews the diff. They read it against the checklist, run the commands that matter for the change, and check that any changed golden is explained. A reviewer who is an AI agent must not be the session that wrote the change. Give every finding a priority (P0–P3). Only a P0 or P1 problem that the pull request introduces blocks the merge. Other findings go in one checklist on the pull request's issue and, after merge, in one follow-up sub-issue of the story. See *Good enough to merge* in [AGENTS.md](AGENTS.md).
5. **Behind `main`?** If GitHub says the branch can merge cleanly and checks are green, do not rebase or force-push just to catch up. Merge `origin/main` into your branch only when there is a conflict or `main` changed something your change depends on. Pull requests are merged with a merge commit, which keeps history intact.
6. **Done includes worktree cleanup.** Every worktree you created is removed (`git worktree remove`) or listed as preserved with a reason. Remove a worktree only after the work is pushed and has a destination: a merged pull request, or an open one named in the handoff. Dirty worktrees are preserved first (commit, push or archive). Unmerged branches are never deleted. The final report states each path and its outcome. Follow "Clean up after a merge" below.

### What CI does for a prose-only change

Installing, building, replaying goldens and booting an Android emulator is wasted on a typo fix, so each of `golden`, `golden-bun`, `browser`, `desktop` (each operating system), `mobile` and `script-dogfood` judges for itself whether its work applies ([ADR 0016](docs/adr/0016-ci-classified-steps.md)). The `changes` job lists the files your pull request changed and gives one verdict. Every one of those jobs still runs. A job whose work is deferred reports the reason and succeeds after skipping its proof steps. `gate` always runs. For a documentation-only (inert) pull request, `checks` keeps only `provenance` (G7 still sees every diff) and `unit` defers entirely, so no tests run and no coverage is collected; `gate` then skips the LCOV merge and coverage threshold, because coverage cannot move when no code changed. Licence, audit and coverage still apply to any change that touches code.

The verdict is "defer" only when **every** changed path is one of these, each of which is read by people and by no CI lane:

- a Markdown file in the repository root (`README.md`, `CONTRIBUTING.md`, ...);
- any Markdown file under `docs/` except `docs/spec/` (the normative spec, which `golden` dump-checks) and `docs/help/` (bundled editor help checked for freshness);
- the `_bmad/` tree except `_bmad/method/scripts/`, `_bmad/scripts/config_utils.py`, `_bmad/config.toml`, `_bmad/custom/config.toml` and `_bmad/custom/ticketing-store-config.toml` (the ticket tests use those inputs);
- issue forms under `.github/ISSUE_TEMPLATE/` (`.md`, `.yml`, `.yaml`).

Anything else runs everything, including all of `packages/`, `tools/`, `stock/`, `golden/` and `_bmad-output/`, all of `docs/spec/`, `.github/workflows/` and the pull request template, non-Markdown files under `docs/`, `package.json` and the lockfile, an empty diff, a path nobody has classified, and every push to `main`. The list is positive on purpose: a new kind of file runs everything until someone decides it is inert. A rename counts both its old and its new path.

Open the job log to see which way it went. A job that defers prints one line, and its later steps show as skipped:

```text
CI classifier [golden]: DEFER - nothing this job guards could have changed; inert: docs/guide.md
```

A job that runs prints the path that forced it:

```text
CI classifier [golden]: RUN - full: tools/ci/classify-changes.mjs
```

If the classifier itself cannot decide (git fails, the diff cannot be parsed, it crashes, its tests fail), every job runs in full and `changes` fails, which fails `gate`. That is a CI problem to report, not something your pull request caused by being small. The classifier is `tools/ci/classify-changes.mjs`; its tests are `pnpm ci:classify:test`. The verdict is computed by the **base branch's** copy of that file (with git replacement objects disabled), so editing the classifier cannot change the verdict on the same pull request — and a change under `tools/ci/` or `.github/workflows/` runs everything anyway.

The classifier is a **scheduling optimisation, not a security boundary**. On a pull request, GitHub runs the workflow from your branch, so the workflow that does the classifying is yours — exactly as with every other job here, which you could also weaken by editing `ci.yml`. What is meant to protect that boundary is review: `.github/CODEOWNERS` **requests** an owner review for `.github/workflows/**` and `tools/ci/**`. It does not block a merge yet — that needs the default-branch ruleset to require review from code owners, and the owner is currently the only collaborator, so nobody else could give that approval. `gate` also fails if a "defer" verdict arrives while the diff touches those paths, which catches a mistake but not a determined author. Do not treat a green `gate` as proof that the workflow itself was not changed; read such a diff.

### Contribute through a fork

If you cannot push to this repository, fork it using GitHub's **Fork** button. Keep `origin` pointing at the upstream repository used by the setup commands, and add your fork as another remote. Check `git remote -v` first so you do not add a duplicate. Replace `YOUR-USERNAME` and the branch name with your own:

```sh
git remote add fork https://github.com/YOUR-USERNAME/rpgtoolkit-reawakened.git
git push -u fork <branch>
```

Open the pull request from your fork's branch to **`tk-reawakened/rpgtoolkit-reawakened:main`**, not to your fork's `main`. GitHub's web interface works without `gh`. Continue fetching `origin/main` for upstream changes. If you originally cloned your fork instead, add the original repository as an `upstream` remote and use `upstream/main` wherever this guide uses `origin/main`.

## Clean up after a merge

Run cleanup from a checkout other than the worktree you are removing. Confirm that GitHub shows your pull request merged and that the worktree has no uncommitted work. Set these variables to your own branch and worktree:

```sh
branch='feat/TICKET-short-name'
worktree='../rpgtoolkit-reawakened.worktrees/short-name'
git fetch origin
git merge-base --is-ancestor "$branch" origin/main
```

**Proceed only if the ancestry check succeeds.** If it fails, the branch may contain work that has not landed, or the merge may have used a different history shape: keep it and ask before deleting anything. For a merged branch, remove the clean worktree and delete the branch without forcing:

```sh
git worktree remove "$worktree"
git branch --set-upstream-to=origin/main "$branch"
git branch -d "$branch"
```

The upstream setting makes `-d` check the merged branch against `origin/main`, even when your current checkout is on another branch. These commands affect only your worktree and branch. Do not force removal, discard uncommitted files or switch someone else's checkout.

There is no need to move a local `main` to start the next task: fetch and create the next worktree from `origin/main`. Update a checkout's local `main` with `git merge --ff-only origin/main` only when you own that checkout and it is already on `main`.

## If you are an AI agent

Read [AGENTS.md](AGENTS.md) first (`CLAUDE.md` imports it, so there is one set of instructions). The rules, the checks and the review are the same as for a person. Work only in your own worktree, run the commands that apply, and say in the pull request what you ran and what you did not. If you do not know something, ask the person driving the work or open an issue; do not invent a requirement, a command or a policy.

## If you are stuck

Ask. Open an issue, or comment on your draft pull request, and describe what you tried. If a task seems to need breaking a guard-rail, stop and ask: exceptions need an ADR. If the docs and the code disagree, fix the doc first (G7) or say so in the issue.

## Clean-room provenance

RPG Toolkit Reawakened is a clean-room rebuild. The legacy RPG Toolkit engine and editor are GPL-2, so none of that source may enter this repository.

- The documents in `docs/` describe legacy behaviour and file layouts in our own words. They are the only source for implementation work.
- Do not open, copy, paraphrase or translate the legacy source while writing code. Contributors and AI agents follow the same rule (see [AGENTS.md](AGENTS.md)).
- If `docs/` is wrong or missing something, fix the doc first in its own commit, then the code.
- Whole legacy sample games are test fixtures fetched at CI time. Never commit them. Small anonymised or authored fixtures may be committed (see "Committed fixtures" below).
- The full rule and its checks are G7 in [docs/guardrails.md](docs/guardrails.md).

## Committed fixtures

The fetched sample games are never committed (G5 rule 4), but a few small
fixtures **are** committed under `packages/core/test/fixtures/`, because the
corpus cannot supply them (ticket 2.22):

- `authored/` — bytes written straight from the byte layouts in
  [docs/spec/formats/](docs/spec/formats/README.md) by `tools/fixtures/author/generate.mjs`:
  detail 4/5/6 tilesets, an isometric `.iso`, three Windows bitmaps (24-bit,
  1-bit and RLE8), four GIFs (still, animated, interlaced and full-table),
  a `.tpk` and a deflated copy of it, a Setup ZIP, a backslash-entry ZIP, a
  `CMP1` standalone EXE and two negative EXE stubs. The tool imports no
  `core` reader or writer, so a fixture cannot "pass by sharing the writer
  primitives". `pnpm fixtures:author:check` re-runs it and fails if the
  committed bytes drift; `pnpm fixtures:author` rewrites them and is a
  deliberate act, exactly like `pnpm golden:record` (G5).
- `movement/` — the movement oracle's fourteen named scenes (ticket 5.2), written
  by the same generator from the rules in
  [docs/spec/engine/movement-and-collision.md](docs/spec/engine/movement-and-collision.md)
  (R-50 to R-54 and the ratifications) and
  [docs/spec/engine/display-input-audio.md](docs/spec/engine/display-input-audio.md#reawakened-gamepad-contract):
  authored boards and actors, fixed-tick recorded inputs, and the expected per-tick
  outcome facts (positions, layers, fired triggers, events). The facts come from
  the reference simulation in `tools/fixtures/movement/`, which imports nothing
  from `packages/core`; `--check` also scans for such an import. There are **no
  state or draw hashes**: the consuming entries assert those. `manifest.json` lists
  every scene and case and the "proposed" rulings (`P-n`) each relies on where the
  spec is silent. `demo-npc-pathfinding` and `demo-npc-battle-trigger` model
  programs from the fetched `demo` game and pin their digests; the files are read
  only when fetched and are never committed.
- `audio/` — the audio oracle's fifteen named scenes (ticket 6.4), written by the same
  generator from the rules in
  [docs/spec/engine/audio-media.md](docs/spec/engine/audio-media.md) (the time model,
  cues, waits, voices, fades, the SoundFont and video rules and the legacy parity
  ledger; each scene file lists the anchors it follows): `board-music-boot`,
  `animation-frame-sfx`, `track-transport`, `loop-and-end-ticks`, `same-file-rules`,
  `voices-and-stealing`, `fades`, `synced-start`, `late-start-catch-up`,
  `media-wait-suspend`, `settings-versus-save`, `soundfont-setting`,
  `battle-music-handoff`, `legacy-parity-ledger` and `video-restarts-music`. Each case
  is a recorded script of effects, commands and inputs with the expected per-tick
  track states, cues (every `AudioCue` in full, ids included), wait wake-ups, end
  events and diagnostics. The facts come from the reference timeline in
  `tools/fixtures/audio/`, which imports nothing from `packages/core`; `--check`
  also scans for such an import. There are **no state or cue hashes**: the consuming
  entries (6.6 onwards) assert those. `manifest.json` lists every scene, case,
  authored file and the "proposed" rulings (`P-n`) the oracle relies on where the
  spec is silent. `files/` holds tiny authored WAV (8 and 16-bit PCM, MS-ADPCM,
  IMA-ADPCM) and MIDI (type 0 and 1, tempo changes, XG and GS dialects) files, each
  with a hand-worked length in ticks and the arithmetic behind it; they are written
  from the public layouts and rule F4, so there is nothing to license. Corpus WAV
  and MIDI lengths are pinned by SHA-256 and checked by an independent reader only
  when the corpus is fetched; the files are never committed. Eight scenes run through
  the real core, tick by tick, in `packages/core/test/audio-scenes.test.ts` (ticket 6.6,
  driver in `audio-oracle.ts`): `board-music-boot`, `animation-frame-sfx`,
  `track-transport`, `loop-and-end-ticks`, `same-file-rules`, `settings-versus-save`,
  `soundfont-setting` and `battle-music-handoff`.
- `real/` — tiny files an editor produced: a detail-1, a detail-2 and a detail-3
  tileset, plus a `.tan` and a `.gph` held for ticket 16.7.
- `anonymised/` — derivatives of real legacy samples, produced by
  `tools/fixtures/author/anonymise.mjs`, which keeps the binary layout but
  replaces every name, description, program and asset filename with a neutral
  placeholder and every content byte with a synthetic pattern. The plan of
  ticket 2.22 records the source paths; the sources themselves are never
  committed.
- `parser-oop/` — four compact RPGCode programs and reviewed `*.ast.json` semantic
  expectations for collection, widget composition, inheritance and references.
  They are independently authored from
  [the language specification](docs/spec/engine/rpgcode-language.md#keywords-and-structure)
  and [the object specification](docs/spec/engine/rpgcode-modules-and-objects.md#objects),
  using neutral names and new method bodies. They are parser-contract goldens,
  not original-engine executions or runtime-parity evidence. Run them with
  `pnpm build` followed by
  `node --test packages/core/test/script-oop-goldens.test.ts`. Successful-node
  line bookkeeping is omitted; malformed-input tests retain code and location.
  Tests never rewrite expectations. Change a golden only after manually
  reviewing its semantic nodes and expression grouping against source and spec.
  Valid documented syntax failures belong in the spec/bug workflow, not in
  narrowed fixtures or expected-failure tests. Known valid forms such as
  `returnMethod` references and conversion declarations are not pinned as failures.

`pnpm fixtures:check` fails when anything under the root `fixtures/` is tracked,
so a fetched file can never be committed by mistake.

## The dump tool and the corpus digest gate

`pnpm dump <path>` walks a legacy project and prints one readable line per file. `<path>` is an extracted project folder, a game folder, or a `.tpk`/standalone EXE package ([packaging-and-paths.md](docs/spec/formats/packaging-and-paths.md)). Each file goes to the reader its extension names (`.gam` [main-file.md](docs/spec/formats/main-file.md), `.brd` [board.md](docs/spec/formats/board.md), `.tst`/`.iso` [tiles.md](docs/spec/formats/tiles.md), `.tbm` [tiles.md#tile-bitmap-tbm](docs/spec/formats/tiles.md#tile-bitmap-tbm), `.anm` [animation.md](docs/spec/formats/animation.md), `.tem`/`.itm`/`.ene` [character.md](docs/spec/formats/character.md), [item.md](docs/spec/formats/item.md), [enemy.md](docs/spec/formats/enemy.md), `.spc`/`.ste`/`.bkg` [battle-data.md](docs/spec/formats/battle-data.md), and so on). Unsupported formats are named rather than silently skipped.

`pnpm dump --json <path>` prints the same report as JSON, with a per-file digest: `core`'s FNV-1a over the canonical JSON of the parsed model (AD-11), or over the decoded RGBA for an image. The report is deterministic — files sorted by path, fixed key order, nothing machine-specific — so a reader or decoder that drifts changes a digest.

That is epic 2's Done-when 1 as a **CI gate**, not a local habit: the required `golden` job (which already runs `pnpm fixtures:fetch`) runs `pnpm dump:check`, which compares the six TK2 games pinned from ludotheque plus existing `demo` and `Basic` games against `golden/legacy-corpus.json`, and the JSON report over committed spec examples against `golden/spec-examples.json`. Current formats must parse with 0 failures and 0 residue; unsupported historical formats remain tracked as expected failures/residue rows naming the ticket that clears each. A changed digest or unexpected failure fails the job.

`pnpm dump:record` and `pnpm dump:record:examples` rewrite expectations deliberately, like `pnpm golden:record`: never run them in CI, never let them run as a side effect, and explain any digest changes in the pull request.

## VS Code web proof cleanup

**Scope note (2026-12-09).** These proofs are post-go-live Phase 2 ([ADR 0049](docs/adr/0049-browser-editor-is-the-go-live-host.md)); they do not gate a go-live pull request.

The proof gives its server two seconds to exit after a graceful stop request. If it stays running, cleanup sends a forced stop and allows one further second for the close notification. Forced or incomplete shutdown is reported as a cleanup failure; it does not turn a failing proof green.

Cleanup still attempts to remove the temporary workspace and keeps the original proof error alongside any teardown errors. These deadlines bound server shutdown, not the authoring scenarios or their assertions.

## Check editor authoring locally

After installing the locked dependencies with the pinned Node version, run:

```sh
pnpm editor:acceptance
```

This builds the required bundles and fetches test data, then checks editor project creation, folders and pickers, exact saves and recovery, program language features, and real fixture execution. Each check names its host or capability; any failure makes the command fail. Heavy browser and workbench proofs run one at a time, so local checks do not need a CI round trip.

The shared tests cover browser, VS Code desktop and VS Code web adapters, including outside-asset copy confirmation/cancellation and the exact bytes saved in the reserved folder. The actual UI proofs run in the browser editor and VS Code for the Web; they do not claim a desktop-app UI run or an OS-picker UI proof for every adapter-level check. Existing focused-proof environment flags cannot shrink this full acceptance command.

Proofs use owned temporary project copies and remove them afterward; VS Code download caches stay outside those copies. The suite does not include standalone Git or optional tutorial/tileset providers, and does not replace the full pull-request gates.

The command chooses separate available local ports for its browser services unless you set their existing port overrides. It never stops or reuses another development server.
