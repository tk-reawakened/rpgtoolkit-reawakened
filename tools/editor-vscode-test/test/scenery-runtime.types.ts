// Compile-time proof that `runSceneryLaunch`'s result type follows `captureScreen` (checked by `typecheck:tests`; the
// function is never called). A literal `false` has no screen, an omitted flag or literal `true` has one, and a flag that
// is only a boolean must be narrowed before the screen is read, because at run time the screen is absent for `false`.
import { runSceneryLaunch, type SceneryRuntimeOptions } from "@tk-reawakened/runner-harness";

declare const general: SceneryRuntimeOptions;
declare const flag: boolean;
const common = { files: new Map(), mainFile: "main.gam", gameIdentity: "types", width: 1, height: 1, ticks: 1 } as const;

export function sceneryRuntimeResultTypes(): number {
  const withoutScreen = runSceneryLaunch({ ...common, captureScreen: false });
  // @ts-expect-error a literal `false` returns no screen
  withoutScreen.screen;
  withoutScreen.state;

  const omitted = runSceneryLaunch(common);
  const requested = runSceneryLaunch({ ...common, captureScreen: true });
  const width = omitted.screen.width + requested.screen.width;

  const dynamic = runSceneryLaunch({ ...common, captureScreen: flag });
  // @ts-expect-error a flag known only to be a boolean may not have a screen
  dynamic.screen.width;
  const narrowedDynamic = "screen" in dynamic ? dynamic.screen.width : 0;

  const widened = runSceneryLaunch(general);
  // @ts-expect-error general options may not have a screen either
  widened.screen.width;
  const narrowedGeneral = "screen" in widened ? widened.screen.width : 0;

  return width + narrowedDynamic + narrowedGeneral;
}
