---
id: 81
type: bug
title: "pnpm typecheck does not cover packages/runner-mobile/app/"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#2779"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2779"
refined: true
hitl: false
risk: low
severity: P2
---

# pnpm typecheck does not cover packages/runner-mobile/app/

## Description

The mobile player page `packages/runner-mobile/app/player.ts` is bundled by `tools/mobile/build.mjs` with esbuild, which strips types without checking them. Neither runner-mobile tsconfig included `app/`, so a type error there was invisible to `pnpm typecheck` and would appear only during a device build or at run time.

## Reproduction

1. Add `const deliberateTypeError: number = "not a number";` to `packages/runner-mobile/app/player.ts`.
2. Run `pnpm typecheck` before the fix: it passes, because no runner-mobile project reads `app/`.
3. After adding `app` to the project `typecheck:tests` config, the same command reports `app/player.ts: Type 'string' is not assignable to type 'number'`.
4. Remove the line; the check is clean.

## Cause Hypothesis

`packages/runner-mobile/tsconfig.test.json` included only `src` and `test`, while the root `typecheck` delegates package tests to its `typecheck:tests` script. The desktop package, by contrast, includes `app` in its own tsconfig.

## Acceptance Criteria

1. **The app page is typechecked**
   **Given** a type error in `packages/runner-mobile/app/player.ts`
   **When** `pnpm typecheck` runs
   **Then** the check fails at that file and line.
2. **The clean tree passes**
   **Given** the type error is removed
   **When** `pnpm typecheck` runs
   **Then** the reporter completes cleanly.
3. **The bundle and runtime are unchanged**
   **Given** the mobile build
   **When** the changed config runs
   **Then** no emitted file or runtime behaviour changes; this is a checking-only change.

## References

- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2779
- config — `packages/runner-mobile/tsconfig.test.json`
- bundle — `tools/mobile/build.mjs`
- comparison — `packages/runner-desktop/tsconfig.json` includes `app`

## Notes

- Decision (2026-12-06): add `app` to the project `typecheck:tests` include rather than create a second tsconfig; the root `typecheck` already builds references first.
- `rootDir` is already `.` and the config is `noEmit`, so no output layout changes.
