import type { RunHandle, RunStatus } from "@tk-reawakened/platform-services";

/** A user's intent to hand focus to the player, canceled by any intervening interaction. */
export interface RunFocusIntent {
  readonly owner: Element | null;
  isCurrent(): boolean;
  dispose(): void;
}

/** Track intent before run preparation awaits, including the editor's save and first-main lookup. */
export function watchRunFocusIntent(owner: Element | null): RunFocusIntent {
  let abandoned = false;
  let disposed = false;
  const onPointerDown = (): void => { abandoned = true; };
  const onFocusIn = (event: FocusEvent): void => {
    if (event.target !== owner && event.target !== document.body && event.target !== document.documentElement
      && !(event.target instanceof Element && event.target.closest('[data-run-tab="true"]') !== null)) abandoned = true;
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape" || (event.target instanceof Element && event.target.closest('[role="tab"]') !== null
      && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key))) abandoned = true;
  };
  const onVisibilityChange = (): void => { if (document.visibilityState !== "visible") abandoned = true; };
  const onWindowBlur = (): void => { abandoned = true; };
  document.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("focusin", onFocusIn, true);
  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("blur", onWindowBlur);
  return {
    owner,
    isCurrent: () => !abandoned && !disposed,
    dispose() {
      if (disposed) return;
      disposed = true;
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("blur", onWindowBlur);
    },
  };
}

/** Stop observing the invocation once the run has reached a browser-visible terminal or active state. */
export function releaseFocusIntentWhenStarted(handle: RunHandle, intent: RunFocusIntent): void {
  let subscription: { dispose(): void } | null = null;
  const check = (status: RunStatus): void => {
    if (status.state === "starting") return;
    intent.dispose();
    subscription?.dispose();
    subscription = null;
  };
  subscription = handle.onStatus(check);
  check(handle.status());
}
