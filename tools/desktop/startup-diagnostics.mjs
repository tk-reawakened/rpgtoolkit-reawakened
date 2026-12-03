export const STARTUP_SNAPSHOT_EXPRESSION = `(() => {
  const host = window.desktop;
  const status = document.querySelector("#live-status");
  const live = window.__live;
  return {
    href: window.location.href,
    readyState: document.readyState,
    title: document.title,
    status: status === null ? null : { text: status.textContent, hidden: status.hidden },
    bridge: host === undefined ? null : {
      launchInfo: typeof host.launchInfo,
      openPackage: typeof host.openPackage,
      debug: typeof host.debug,
    },
    live: live === undefined ? null : { tick: live.tick ?? null, error: live.error ?? null },
    startupTrace: window.__tkrStartupTrace ?? null,
  };
})()`;

export function hasAdvancingLiveStatus(live) {
  return live !== null && typeof live === "object" && typeof live.tick === "number" && live.tick > 0;
}

export async function desktopStartupFailure({ reason, target, evaluatePage }) {
  let page = null;
  let captureError = null;
  try {
    page = await evaluatePage(STARTUP_SNAPSHOT_EXPRESSION, { timeoutMs: 1_500 });
  } catch (error) {
    captureError = error instanceof Error ? error.message : String(error);
  }

  const evidence = {
    target: {
      id: target?.id ?? null,
      type: target?.type ?? null,
      url: target?.url ?? null,
      title: target?.title ?? null,
    },
    page,
    ...(captureError === null ? {} : { captureError }),
  };
  const failure = new Error(`${reason}; startup evidence: ${JSON.stringify(evidence)}`);
  failure.name = "DesktopStartupError";
  return failure;
}
