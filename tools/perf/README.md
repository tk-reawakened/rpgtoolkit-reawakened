# Player performance profiling

Profiles the live web player — the same page the editor's Run panel loads in its iframe — while the player walks
around, and reports frame timing, tick rate, long tasks and the hottest functions. It is a developer tool, not a test.

## Setup (once per checkout)

```bash
pnpm install
pnpm build
pnpm browser:build
pnpm fixtures:fetch
node tools/make-package/run.mjs fixtures/legacy/demo --closing-plan golden/closing/plan.json --game demo --out fixtures/packages/demo.tpk --title Demo
```

If Playwright's Chromium is missing locally, install it with `pnpm exec playwright install chromium`.

## Run

```bash
pnpm perf:player
```

That is `node tools/perf/profile-player.mjs --package demo --seconds 8`; call the script directly to pass options.
These timings are advisory and never gate CI. The checks that gate are deterministic work-count budgets
(`packages/*/test/perf-budget-*.test.ts`), per [ADR 0036](../../docs/adr/0036-performance-budgets.md).

Options: `--headed` shows the browser; `--swiftshader` forces software GL (use it only where there is no GPU, such as a
cloud container, because it caps the frame rate); `--out <dir>` (default `.perf/`); `--port <n>` (default 4173); `--executable <path>` uses a specific Chromium binary.

The profile is written to `.perf/<package>.cpuprofile`; load it in Chrome DevTools (Performance panel, "Load profile").
`node tools/perf/summarize-profile.mjs <file>` prints the self/inclusive table again.

## Baseline (2026-11-15, demo, cloud container, software GL)

| Measurement | Value |
|---|---|
| Frame rate | ~15 fps (p50 frame 67 ms) |
| Ticks per second | ~62 (the simulation keeps time; frames are what drop) |
| Long tasks in 8 s | 97 (~6 s total) |
| `hashGameState` | ~71% of CPU, ~50 ms per call, once per `advance` |
| Game simulation (`runPhase`) | ~0.4 ms per frame |

The cause was the state hash over `vm.defOwners`, which repeats the bundled `stock_battle` (112 KB) and `stock_menu`
(76 KB) source once per function they define (151 entries, ~14.6 MB). `stock_menu`'s source has a non-ASCII em dash,
so its copies missed the ASCII transition cache in `packages/core/src/save/hash.ts` and were UTF-8 encoded and hashed
byte by byte on every frame. The repetition itself was fixed by #2767, which is now on main.

## Historical measurements (2026-11-15, demo, Apple-silicon Mac, real GPU, 120 Hz display, `--headed`)

These earlier runs waited for a tick count but did not verify entry into the board. The demo requires Enter at its
title screen, so these figures do **not** establish walking-gameplay performance (#2794). The tool now passes the
title screen and records the active board before sampling.

| Measurement | Before | After #2766 (non-ASCII transition cache) | After #2766 + #1890 (hash on request) |
|---|---|---|---|
| Frame rate | 8.5 fps | 111 fps | 119 fps (display cap) |
| Frame p50 / p99 | 117 ms / 354 ms | 8.3 ms / 31 ms | 8.3 ms / 16.5 ms |
| Long tasks in 8 s | 73 (9.2 s) | 2 (0.17 s) | 0 |
| Main thread idle | ~0% | 12.5% | 71% |
| Hashing self time (`process`, `utf8Encode`, `serialize`, `hashGameState`, `tagNonFinite`) | ~89% | ~42% | ~5% |

With #1890 the live player creates its engine with `stateHashInReports: "on-request"`, reads the hash only when it
posts a status to the editor or refreshes its report text (at most every 250 ms, or at once when the status changes),
and hashes lazily for `window.__live.stateHash`.

## Integration measurement (2026-11-15, actual demo board)

Apple M1 Pro, 16 GiB RAM, Node 24.21.0, headed Playwright Chromium with default GPU, eight-second requested runs.
Both runs reached `boards/start.brd` before profiling. The baseline is main `3e61f3c2a`, which already includes #2767;
the candidate integrates #1890/#2766 and the diagnostics fixes. These are single-run advisory observations.

| Measurement | Current main | Integrated branch |
|---|---:|---:|
| Frame rate | 25.9 fps | 39.0 fps |
| Frame p50 / p99 | 41.6 / 73.9 ms | 27.2 / 57.0 ms |
| Long tasks | 54 (3217 ms total) | 4 (214 ms total) |
| Ticks per second | 61.8 | 62.7 |
| Measured duration | 8.805 s | 8.674 s |

Run `node tools/perf/profile-player.mjs --package demo --seconds 8 --headed` after the setup above. The integration
removes whole-state report hashing from ordinary live advances; an explicit read still hashes the current state,
and editor status reads remain throttled to 250 ms. FNV transitions retain exact hashes and avoid repeated UTF-8
scans after a cache lane is learned. The proposed 64 KiB warm re-hash work budget is unchanged.

The game still misses display rate: `encodeSurfaceBytes` accounts for 31.4% of sampled self CPU in the candidate.
The remaining surface/rendering performance is tracked separately in #2795; this integration does not claim to fix it.

## Surface presentation encoding follow-up (#2795, 2026-11-19)

Apple M1 Pro, 16 GiB RAM, Darwin 27.2.0 arm64, Node 26.13.0, headed Playwright Chromium with default GPU, eight-second
requested runs. Both profiles reached `boards/start.brd`; the baseline is current main `368bb7e72e0918e56915ae8913c3508c2a71ef2e`,
and the candidate defers canonical screen encoding while preserving nested alias commits through snapshots and rollback.
These are single-run advisory observations, not CI thresholds.

| Measurement | Current-main baseline | Pre-final candidate |
|---|---:|---:|
| Frame rate | 101.5 fps | 120.6 fps (display cap) |
| Frame p50 / p90 / p99 | 8.4 / 16.6 / 17.5 ms | 8.3 / 9.0 / 9.3 ms |
| Maximum frame | 116.5 ms | 108.1 ms |
| Long tasks | 0 | 0 |
| Ticks per second | 60.9 | 60.9 |
| Measured duration | 8.226 s | 8.132 s |
| `encodeSurfaceBytes` self CPU | 28.0% (2337 ms) | not among sampled self-CPU rows |

The current-main trace is `.perf/issue-2795-before-latest/demo.cpuprofile`; the pre-final candidate trace is
`.perf/issue-2795-final/demo.cpuprofile`. `refreshFrame` hands the rasterizer-owned frame to surface 0 without encoding
a full-screen base64 snapshot per frame. Whole-state snapshots, saves and scene checkpoints materialize the derived
surface; external phase/reset registrations, script observers and plugin/host-object state access flush and materialize
before callbacks, and external plugin `refreshScreen` calls materialize after refreshing. When mutable state has escaped,
completed-tick observers run after new presentation pixels are canonical, and `advance` returns with retained references
canonical. Trusted core-owned phase and reset registrations that do not inspect surface pixels use the deferred path.

The displayed candidate profile predates the final correctness refinements to surface batching. The final revision was not
re-profiled, so these single-run values are context only and do not establish final-source performance.

Presentation does constant metadata work without scanning or copying pixels. Deterministic regressions cover the
player registration wiring's zero-byte changed-frame budget, canonical external callback, edit, reset, plugin, save and
checkpoint boundaries, and nested alias commits through snapshot and rollback.

## Sprite colour-key correction (#3029)

Apple M1 Pro, 16 GiB RAM, Darwin arm64, Node 24.21.0, headless Playwright Chromium with default GPU.
Both eight-second `pnpm perf:player` runs used the same demo package (SHA-256
`fd806539d1c3ed65adb53b1019f95c404e207aed2e9bbb7867c25adec636838b`) and reached `boards/start.brd`.
These are single-run advisory observations, not evidence of a speedup.

| Measurement | Before | Explicit-null correction |
|---|---:|---:|
| Frame rate | 42.8 fps | 43.4 fps |
| Frame p50 / p99 | 16.7 / 33.4 ms | 16.7 / 33.4 ms |
| Long tasks | 0 | 0 |
| Ticks per second | 61.0 | 60.8 |
| Measured duration | 8.505 s | 8.499 s |

The compositor performs constant-work key selection for each visible sprite: omitted keys inherit, while
explicit `null` disables keying. It scans no pixels and copies no state. The legacy picture fallback now reuses
one immutable white-key value rather than allocating that value for every default-key picture sprite.

## Animated board tile selection (#5)

Darwin arm64, Node 26.13.0, default GPU, the same demo package (SHA-256
`fd806539d1c3ed65adb53b1019f95c404e207aed2e9bbb7867c25adec636838b`) and the same `pnpm perf:player` command
(`--package demo --seconds 8`) in a temporary checkout of baseline `d0d1bcec78a59d11ae8a0831e861328c33a0ad8c`
and the implementation worktree. Both runs reached `boards/start.brd`. Single-run observations; not evidence of a
speedup.

| Measurement | Baseline `d0d1bce` | Animated tile selection |
|---|---:|---:|
| Frame rate | 42.3 fps | 42.0 fps |
| Frame p50 / p90 / p99 | 16.7 / 33.4 / 33.4 ms | 16.7 / 33.4 / 33.4 ms |
| Long tasks | 0 | 0 |
| Ticks per second | 61.0 | 60.9 |
| Measured duration | 8.511 s | 8.472 s |
| `currentDrawList` self time in sampled profile | 15 ms | 9 ms |

The sampled profiles were 8.642 s (baseline) and 8.601 s (implementation). The added per-tick work is one null
selection check per rendered board tile (no new per-tick allocation or frame-list traversal); static tile selection
still returns immediately. Rasterization and surface encoding remain the dominant measured work.

## Trigger-provenance profile (#1643, 2026-11-21)

The headless `pnpm perf:player` run (without `--headed`) timed out after 120 seconds before producing a profile. No
before/after metrics are available; performance remains unverified.

## Placed pack image walk-behind (#1852, #3312)

Apple M1 Pro, 16 GiB, Darwin arm64, Node 24.21.0, headless Chromium with default GPU. Both `pnpm perf:player`
runs reached `boards/start.brd` in the same demo package (`fd806539d1c3ed65adb53b1019f95c404e207aed2e9bbb7867c25adec636838b`).

| Measurement | Baseline `bf348bf44` | Image redraw with lazy per-frame lookup |
|---|---:|---:|
| Frame rate | 51.8 fps | 29.0 fps |
| Frame p50 / p99 | 16.7 / 33.4 ms | 33.3 / 100.0 ms |
| Long tasks | 0 | 26 (1644 ms total) |
| Ticks per second | 60.8 | 61.1 |
| `currentDrawList` sampled self time | 12 ms | 10 ms |

These single-run observations include concurrent workstation activity; they do not isolate the reported frame-rate
difference. The first active under vector lazily resolves normal-position images once per draw. Each affected
sprite row checks visible images on its promoted layers and emits only intersecting spans. The deterministic
budget test limits each image to one ordinary lookup and one redraw lookup per frame across six covered actors.
Transparency is checked only on the clipped spans and only for a translucent silhouette. No world state is copied.

## Verified final source (2026-11-22, demo board, real GPU)

This closes the verification #2795 asked for: the profile below runs the merged source, not a feature branch.
Apple M1 Pro, 16 GiB RAM, macOS 27.2, Node 26.13.0, headed Playwright Chromium with default GPU on a 120 Hz
display. Three consecutive `pnpm perf:player` runs (eight seconds each), every one confirmed on `boards/start.brd`
before sampling.

| Measurement | Run 1 | Run 2 | Run 3 |
|---|---:|---:|---:|
| Frame rate | 120.5 fps | 120.7 fps | 117.5 fps |
| Frame p50 / p90 / p99 | 8.3 / 9.0 / 9.3 ms | 8.3 / 9.0 / 9.3 ms | 8.3 / 9.2 / 15.8 ms |
| Long tasks in 8 s | 0 | 0 | 0 |
| Ticks per second | 60.8 | 60.6 | 60.7 |

Runs 1 and 2 sit at the display cap. The p99 and frame-rate spread in run 3 is workstation noise (its maximum frame
was 83.4 ms, one dropped frame); no run recorded a long task. Simulation keeps time at 60.7 ticks per second.

The **Integration measurement** table above (39.0 fps, p50 27.2 ms, 4 long tasks) measured the `feat/1890` branch
before #3264 and #3283 deferred screen encoding for live frames. It is history, not the current state: the merged
source no longer shows `encodeSurfaceBytes` among the top costs at all. Inclusive hot paths now are
`refreshPresentedFrame` (36.8%), `rasterizeWithBlendTarget` (23.1%), `blend`/`drawBlit` (7.1%/15.6%) and
`hashDrawList` (10.9%), which is the deferred-frames design behaving as intended: most frames present without
re-encoding, and the hash covers a draw list rather than encoded bytes.

Reproduce with `pnpm build && pnpm browser:build && pnpm perf:player --headed`. The numbers are advisory and never
gate CI; the gating checks remain the deterministic work-count budgets in `packages/*/test/perf-budget-*.test.ts`.

## Stock menu redraws (#5187, #5188)

Apple M1 Pro, macOS 27.2, Node 26.13.1, headless Chromium on the real GPU (ANGLE Metal), BASIC DEMO, main menu open,
Down or Up pressed repeatedly. "Compiler off" starts Chromium with `--js-flags=--no-opt --no-maglev --no-sparkplug`, a
stand-in for Edge's "Enhance your security on the web", which turns JavaScript compilation off. One run each, with a
one-off script; "before" is `176ad960e`.

| Measurement | Before | After |
|---|---:|---:|
| Compiler on: frame p50 / p90 / max | 16.7 / 16.8 / 66.7 ms | 16.7 / 16.7 / 50.0 ms |
| Compiler on: `rasterize` inclusive time | 554 of 6,724 ms | 0 of 6,411 ms |
| Compiler off: frame p50 / p90 / max | 33.3 / 883.3 / 1,066.7 ms | 33.3 / 83.2 / 166.7 ms |
| Compiler off: `rasterize` inclusive time | 13,956 of 19,672 ms | 0 of 7,199 ms |

Cost per tick: a committed frame copies the pixels of each persistent surface it draws from (a 640x480 overlay is
1.2 MB) and replays nothing until something reads it. Before, it decoded every live surface and replayed the whole
frame. With the compiler off, most of what is left is `hashDrawList` (4,288 ms, #1873) and encoding drawn surfaces.

Walking does not use a menu and is unchanged. `perf:player --package BASIC-DEMO`, default headless GL, two runs each:
27.3 and 29.3 fps before, 24.7 and 30.3 fps after; p90 116.6 and 100.1 ms before, 116.6 and 100.0 ms after.

## Walking animation continuity (#3914)

Apple M1 Pro, 16 GiB, Darwin 27.2.0 arm64, Node 26.13.1, headless Chromium with default GPU.
Reduced `perf:player` samples used `node tools/perf/profile-player.mjs --package demo --seconds 0.5`;
the tool completes its held-key interval, so the measured windows were about one second.
Both reached `boards/start.brd` in demo package SHA-256
`fd806539d1c3ed65adb53b1019f95c404e207aed2e9bbb7867c25adec636838b`.
The baseline uses `animation.ts` from `5cd9756c83fbb1fa0e131f769650c034b858fdbb`; other player sources are identical.

| Measurement | Baseline | Walking fix |
|---|---:|---:|
| Frame rate | 48.0 fps | 45.3 fps |
| Frame p50 / p99 | 16.7 / 150.1 ms | 16.7 / 166.6 ms |
| Long tasks | 0 | 1 (53 ms) |
| Measured duration | 1.020 s | 1.081 s |

These short, single-run observations do not establish a speedup or a regression.
The animation change does constant scalar work per visible actor: it checks whether a completed step
actually displaced the actor this tick and resets the clock on the first stationary tick.
It adds no allocations, state fields, pixel scans, hashing or serialization.

## Presented screen on demand (2026-12-13, Basic Demo home board, #1874)

Apple M1 Pro, headed Playwright Chromium with the default GPU, the demo created and run inside the browser editor and the
player walking for eight seconds. Other work was running on the machine, so treat these single runs as advisory. "No JIT"
is Chromium with `--js-flags=--jitless`, which stands in for a browser that turns JavaScript compilation off for a site,
as Microsoft Edge's enhanced security mode can. A screen recording from Edge showed the same roughly 470 ms walking frames.

| Walking | Before | After |
|---|---:|---:|
| Frame rate | 79 fps | 117 fps |
| Frame p50 / p99 | 9 / 18 ms | 8 / 10 ms |
| Frame rate, no JIT | 2.8 fps | 25 fps |
| Frame p50 / p99, no JIT | 458 / 484 ms | 32 / 102 ms |

Before, every changed frame was also drawn on the CPU in case a script read the screen, and the draw list was hashed a
second time for the report. Now the CPU drawing waits until something reads it, and the report's hash is computed when it
is read. `perf-budget-presented-frame.test.ts` holds the first at zero.
