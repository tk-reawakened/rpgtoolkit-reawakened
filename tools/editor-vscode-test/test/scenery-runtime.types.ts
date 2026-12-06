// Compile-time proof that `runSceneryLaunch`'s result type follows what the options guarantee about `captureScreen`
// (checked by `typecheck:tests`; the function is never called). Only a literal `false` or `true` promises anything. A
// flag that is merely a boolean, a missing flag, or a wrapper's `Omit` of the option (whose run-time object may still
// carry `false`) must be narrowed before the screen is read, because at run time the screen is absent for `false`.
import { runSceneryLaunch, type SceneryRuntimeOptions } from "@tk-reawakened/runner-harness";

declare const general: SceneryRuntimeOptions;
declare const flag: boolean;
const common = { files: new Map(), mainFile: "main.gam", gameIdentity: "types", width: 1, height: 1, ticks: 1 } as const;

/** A typical wrapper: it forwards the caller's options without a flag type, but a caller can still pass `false`. */
function wrapper(options: Omit<SceneryRuntimeOptions, "captureScreen">) {
  return runSceneryLaunch(options);
}

export function sceneryRuntimeResultTypes(): number {
  const withoutScreen = runSceneryLaunch({ ...common, captureScreen: false });
  // @ts-expect-error a literal `false` returns no screen
  withoutScreen.screen;
  withoutScreen.state;

  const requested = runSceneryLaunch({ ...common, captureScreen: true });
  const width = requested.screen.width;

  // @ts-expect-error a missing flag promises no screen, so it must be narrowed
  runSceneryLaunch(common).screen.width;
  const narrowedMissing = "screen" in runSceneryLaunch(common) ? 1 : 0;

  const dynamic = runSceneryLaunch({ ...common, captureScreen: flag });
  // @ts-expect-error a flag known only to be a boolean may not have a screen
  dynamic.screen.width;
  const narrowedDynamic = "screen" in dynamic ? dynamic.screen.width : 0;

  const widened = runSceneryLaunch(general);
  // @ts-expect-error general options may not have a screen either
  widened.screen.width;
  const narrowedGeneral = "screen" in widened ? widened.screen.width : 0;

  // A variable is not checked for excess properties, so an `Omit` wrapper can be handed an object that carries `false`.
  const carriesFalse = { ...common, captureScreen: false };
  const forwarded = wrapper(carriesFalse);
  // @ts-expect-error the wrapper's result may have no screen: its caller can pass `captureScreen: false` as a variable
  forwarded.screen.width;
  const narrowedWrapper = "screen" in forwarded ? forwarded.screen.width : 0;

  return width + narrowedMissing + narrowedDynamic + narrowedGeneral + narrowedWrapper;
}
