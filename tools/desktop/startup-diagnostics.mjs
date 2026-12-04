const MAX_TEXT_LENGTH = 240;
const MAX_TRACE_EVENTS = 32;
export const REQUIRED_STARTUP_STAGES = [
  "renderer.started",
  "host-check",
  "launch-info.pending",
  "launch-info.resolved",
  "package-open.pending",
  "package-open.resolved",
  "game-package.decode.pending",
  "game-package.decode.resolved",
  "bundled-manifest.pending",
  "bundled-manifest.resolved",
  "bundled-assets.pending",
  "bundled-assets.resolved",
  "webgl2-context.pending",
  "webgl2-context.resolved",
  "desktop-debug.pending",
  "desktop-debug.resolved",
  "live-session.pending",
  "live-session.resolved",
  "first-advance.pending",
  "live-status.published",
];

function safeText(value) {
  if (value === null || value === undefined) return null;
  return String(value)
    // An opaque URL can contain spaces, quotes and newlines. There is no safe end delimiter in free text.
    .replace(/\b((?:data|javascript|mailto|blob|about):|[a-z][a-z0-9+.-]+:(?!\/\/)(?=\S))[\s\S]*/i, "$1<redacted>")
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s"'<>]*/gi, (match) => safeDesktopUrl(match))
    .replace(/\bfile:\/\/\/[^\s"'<>]*/gi, "file://<path>")
    .replace(/(?<![:/])\/[^\s"'<>]*/g, "<path>")
    .replace(/\b[A-Za-z]:[\\/][^\s"'<>]*/g, "<path>")
    .slice(0, MAX_TEXT_LENGTH);
}
export function safeDesktopUrl(value) {
  if (value === null || value === undefined) return null;
  try {
    const url = new URL(String(value));
    if (url.protocol === "app:") {
      if (url.host !== "player" || url.username !== "" || url.password !== "" || url.port !== "") return "app:<redacted>";
      return `app://player${url.pathname}`.slice(0, MAX_TEXT_LENGTH);
    }
    return `${url.protocol}<redacted>`;
  } catch {
    return "<malformed-url>";
  }
}


function safeTrace(trace) {
  if (trace === null || typeof trace !== "object") return null;
  const events = Array.isArray(trace.events) ? trace.events.slice(-MAX_TRACE_EVENTS).map((event) => ({
    stage: safeText(event?.stage),
    elapsedMs: Number.isFinite(event?.elapsedMs) ? event.elapsedMs : null,
    ...(event?.error === undefined ? {} : { error: safeText(event.error) }),
  })) : [];
  return {
    current: safeText(trace.current),
    expectedPackageSha256: safeText(trace.expectedPackageSha256),
    packageSha256: safeText(trace.packageSha256),
    events,
  };
}

function safePage(page) {
  if (page === null || typeof page !== "object") return null;
  const status = page.status;
  const bridge = page.bridge;
  const live = page.live;
  const progress = page.startupProgress;
  return {
    href: safeDesktopUrl(page.href),
    readyState: safeText(page.readyState),
    title: safeText(page.title),
    status: status === null || status === undefined ? null : {
      text: safeText(status.text),
      hidden: typeof status.hidden === "boolean" ? status.hidden : null,
    },
    bridge: bridge === null || bridge === undefined ? null : {
      launchInfo: safeText(bridge.launchInfo),
      openPackage: safeText(bridge.openPackage),
      debug: safeText(bridge.debug),
    },
    live: live === null || live === undefined ? null : {
      tick: Number.isSafeInteger(live.tick) ? live.tick : null,
      error: safeText(live.error),
    },
    visibilityState: safeText(page.visibilityState),
    hasFocus: typeof page.hasFocus === "boolean" ? page.hasFocus : null,
    startupProgress: progress === null || progress === undefined ? null : {
      frameCallbacks: Number.isSafeInteger(progress.frameCallbacks) ? progress.frameCallbacks : null,
      advanceResolutions: Number.isSafeInteger(progress.advanceResolutions) ? progress.advanceResolutions : null,
      advanceErrors: Number.isSafeInteger(progress.advanceErrors) ? progress.advanceErrors : null,
      submittedTicks: Number.isSafeInteger(progress.submittedTicks) ? progress.submittedTicks : null,
      lastSubmittedTicks: Number.isSafeInteger(progress.lastSubmittedTicks) ? progress.lastSubmittedTicks : null,
      lastTick: Number.isSafeInteger(progress.lastTick) ? progress.lastTick : null,
      lastFrameElapsedMs: Number.isSafeInteger(progress.lastFrameElapsedMs) ? progress.lastFrameElapsedMs : null,
      lastAdvanceElapsedMs: Number.isSafeInteger(progress.lastAdvanceElapsedMs) ? progress.lastAdvanceElapsedMs : null,
      lastAdvanceError: safeText(progress.lastAdvanceError),
    },
    startupTrace: safeTrace(page.startupTrace),
  };
}

function safeTarget(target) {
  if (target === null || typeof target !== "object") return null;
  return {
    id: safeText(target.id),
    type: safeText(target.type),
    url: safeDesktopUrl(target.url),
    title: safeText(target.title),
  };
}

export function selectExpectedDesktopTarget(entries, expectedUrl) {
  if (!Array.isArray(entries)) return null;
  const target = entries.find((entry) =>
    entry?.type === "page"
    && entry.url === expectedUrl
    && typeof entry.id === "string"
    && typeof entry.webSocketDebuggerUrl === "string");
  return target === undefined ? null : {
    id: target.id,
    type: target.type,
    url: target.url,
    title: typeof target.title === "string" ? target.title : "",
    webSocketDebuggerUrl: target.webSocketDebuggerUrl,
  };
}
export function selectDesktopBootstrapTarget(entries) {
  if (!Array.isArray(entries)) return null;
  const matches = entries.filter((entry) =>
    entry?.type === "page"
    && (entry.url === "" || entry.url === "about:blank")
    && typeof entry.id === "string"
    && typeof entry.webSocketDebuggerUrl === "string");
  if (matches.length !== 1) return null;
  const target = matches[0];
  return {
    id: target.id,
    type: target.type,
    url: target.url,
    title: typeof target.title === "string" ? target.title : "",
    webSocketDebuggerUrl: target.webSocketDebuggerUrl,
  };
}

export function isOwnedDesktopBootstrapDocument(page, expectedProcessId, expectedWebContentsId) {
  return Number.isSafeInteger(expectedProcessId)
    && Number.isSafeInteger(expectedWebContentsId)
    && page?.href === "about:blank"
    && page.readyState === "complete"
    && page.bootstrap?.processId === expectedProcessId
    && page.bootstrap?.webContentsId === expectedWebContentsId;
}

export function observedDesktopTarget(entries) {
  if (!Array.isArray(entries)) return null;
  const target = entries.find((entry) => entry?.type === "page" && typeof entry.url === "string" && entry.url.startsWith("app://"))
    ?? entries.find((entry) => entry?.type === "page" && typeof entry.url === "string")
    ?? entries.find((entry) => typeof entry?.url === "string" && entry.url.startsWith("app://"));
  return target === undefined ? null : safeTarget(target);
}

export function hasAdvancingLiveStatus(live) {
  return live !== null
    && typeof live === "object"
    && typeof live.tick === "number"
    && live.tick > 0
    && (live.error === undefined || live.error === null);
}

export function hasCompleteStartupTrace(trace, expectedPackageSha256) {
  if (trace === null
    || typeof trace !== "object"
    || typeof expectedPackageSha256 !== "string"
    || !/^[a-f0-9]{64}$/.test(expectedPackageSha256)
    || trace.current !== "live-status.published"
    || trace.expectedPackageSha256 !== expectedPackageSha256
    || trace.packageSha256 !== expectedPackageSha256
    || !Array.isArray(trace.events)
    || trace.events.length > MAX_TRACE_EVENTS
    || trace.events.at(-1)?.stage !== "live-status.published") return false;

  let nextStage = 0;
  for (const event of trace.events) {
    if (event?.stage === REQUIRED_STARTUP_STAGES[nextStage]) nextStage += 1;
  }
  return nextStage === REQUIRED_STARTUP_STAGES.length;
}

export function hasReadyDesktopStatus(live, trace, expectedPackageSha256, traceRequired) {
  return hasAdvancingLiveStatus(live)
    && (!traceRequired || hasCompleteStartupTrace(trace, expectedPackageSha256));
}
export async function waitForExpectedPageUrl(evaluatePage, expectedUrl, sleep, attempts = 40) {
  for (let poll = 0; poll < attempts; poll += 1) {
    const observedPage = await evaluatePage("({ href: window.location.href, readyState: document.readyState })", { timeoutMs: 1_500 });
    if (observedPage?.href === expectedUrl) return observedPage;
    if (poll + 1 < attempts) await sleep(50);
  }
  return null;
}

export const STARTUP_SNAPSHOT_EXPRESSION = `(() => {
  const limit = ${MAX_TEXT_LENGTH};
  const text = value => value === null || value === undefined ? null : String(value).slice(0, limit);
  const host = window.desktop;
  const status = document.querySelector("#live-status");
  const live = window.__live;
  const trace = window.__tkrStartupTrace;
  const progress = window.__tkrStartupProgress;
  return {
    href: text(window.location.href),
    readyState: text(document.readyState),
    title: text(document.title),
    status: status === null ? null : { text: text(status.textContent), hidden: Boolean(status.hidden) },
    bridge: host === undefined ? null : {
      launchInfo: typeof host.launchInfo,
      openPackage: typeof host.openPackage,
      debug: typeof host.debug,
    },
    live: live === undefined ? null : {
      tick: Number.isSafeInteger(live.tick) ? live.tick : null,
      error: text(live.error),
    },
    visibilityState: text(document.visibilityState),
    hasFocus: document.hasFocus(),
    startupProgress: progress === undefined ? null : {
      frameCallbacks: Number.isSafeInteger(progress.frameCallbacks) ? progress.frameCallbacks : null,
      advanceResolutions: Number.isSafeInteger(progress.advanceResolutions) ? progress.advanceResolutions : null,
      advanceErrors: Number.isSafeInteger(progress.advanceErrors) ? progress.advanceErrors : null,
      submittedTicks: Number.isSafeInteger(progress.submittedTicks) ? progress.submittedTicks : null,
      lastSubmittedTicks: Number.isSafeInteger(progress.lastSubmittedTicks) ? progress.lastSubmittedTicks : null,
      lastTick: Number.isSafeInteger(progress.lastTick) ? progress.lastTick : null,
      lastFrameElapsedMs: Number.isSafeInteger(progress.lastFrameElapsedMs) ? progress.lastFrameElapsedMs : null,
      lastAdvanceElapsedMs: Number.isSafeInteger(progress.lastAdvanceElapsedMs) ? progress.lastAdvanceElapsedMs : null,
      lastAdvanceError: text(progress.lastAdvanceError),
    },
    startupTrace: trace === undefined ? null : {
      current: text(trace.current),
      expectedPackageSha256: text(trace.expectedPackageSha256),
      packageSha256: text(trace.packageSha256),
      events: Array.isArray(trace.events) ? trace.events.slice(-${MAX_TRACE_EVENTS}).map(event => ({
        stage: text(event?.stage),
        elapsedMs: Number.isFinite(event?.elapsedMs) ? event.elapsedMs : null,
        ...(event?.error === undefined ? {} : { error: text(event.error) }),
      })) : [],
    },
  };
})()`;

export async function desktopStartupFailure({ reason, originalError, target, expectedUrl, evaluatePage }) {
  let page = null;
  let captureError = null;
  try {
    page = safePage(await evaluatePage(STARTUP_SNAPSHOT_EXPRESSION, { timeoutMs: 1_500 }));
  } catch (error) {
    captureError = safeText(error instanceof Error ? error.message : String(error));
  }

  const errorRecord = originalError === undefined || originalError === null ? null : {
    name: safeText(originalError instanceof Error ? originalError.name : "Error"),
    message: safeText(originalError instanceof Error ? originalError.message : String(originalError)),
  };
  const evidence = {
    expectedUrl: safeDesktopUrl(expectedUrl),
    target: safeTarget(target),
    page,
    originalError: errorRecord,
    ...(captureError === null ? {} : { captureError }),
  };
  const failure = new Error(`${safeText(reason) ?? "desktop startup failed"}; startup evidence: ${JSON.stringify(evidence)}`);
  failure.name = "DesktopStartupError";
  return failure;
}
