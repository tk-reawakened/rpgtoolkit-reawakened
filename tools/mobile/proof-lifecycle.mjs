const MAX_LIFECYCLE_EVENTS = 64;
const MAX_EVENT_TEXT_LENGTH = 300;

function safeRead(read, fallback = null) {
  try {
    return read();
  } catch {
    return fallback;
  }
}

function safeLocation(value) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname}`;
  } catch {
    return null;
  }
}

function boundedText(value) {
  return String(value).slice(0, MAX_EVENT_TEXT_LENGTH);
}

export function observePageLifecycle(page, device, now = Date.now) {
  const context = page.context();
  const events = [];
  const add = (type, details = {}) => {
    events.push({ type, atEpochMs: now(), ...details });
    if (events.length > MAX_LIFECYCLE_EVENTS) events.shift();
  };
  const onClose = () => add("page-close", { url: safeRead(() => safeLocation(page.url())) });
  const onCrash = () => add("page-crash", { url: safeRead(() => safeLocation(page.url())) });
  const onContextClose = () => add("context-close");
  const onDeviceClose = () => add("device-close");
  const onPageError = (error) => add("page-error", { message: boundedText(error?.stack ?? error) });
  const onConsole = (message) => {
    const level = safeRead(() => message.type(), "unknown");
    if (level !== "error" && level !== "warning") return;
    const location = safeRead(() => message.location(), {});
    add("console", {
      level,
      message: boundedText(safeRead(() => message.text(), "")),
      location: safeLocation(location.url),
    });
  };
  const onFrameNavigated = (frame) => {
    if (safeRead(() => frame === page.mainFrame(), false)) {
      add("main-frame-navigation", { url: safeRead(() => safeLocation(frame.url())) });
    }
  };

  page.on("close", onClose);
  page.on("crash", onCrash);
  page.on("pageerror", onPageError);
  page.on("console", onConsole);
  page.on("framenavigated", onFrameNavigated);
  context.on("close", onContextClose);
  if (typeof device?.on === "function") device.on("close", onDeviceClose);
  add("observer-attached", { url: safeRead(() => safeLocation(page.url())) });

  const remove = (emitter, event, listener) => {
    if (typeof emitter.off === "function") emitter.off(event, listener);
    else emitter.removeListener?.(event, listener);
  };
  return {
    snapshot() {
      const pages = safeRead(() => context.pages(), []);
      return {
        observedAtEpochMs: now(),
        pageIsClosed: safeRead(() => page.isClosed(), null),
        pageUrl: safeRead(() => safeLocation(page.url())),
        contextPageCount: Array.isArray(pages) ? pages.length : null,
        deviceSerial: safeRead(() => device?.serial?.()),
        events: events.map((event) => ({ ...event })),
      };
    },
    dispose() {
      remove(page, "close", onClose);
      remove(page, "crash", onCrash);
      remove(page, "pageerror", onPageError);
      remove(page, "console", onConsole);
      remove(page, "framenavigated", onFrameNavigated);
      remove(context, "close", onContextClose);
      if (typeof device?.off === "function") device.off("close", onDeviceClose);
      else device?.removeListener?.("close", onDeviceClose);
    },
  };
}

/**
 * Track one active page at a time. Setting a replacement retires the old observer before the caller closes the old
 * device/page, so a later failure cannot accidentally snapshot a deliberately retired target.
 */
export function createPageTracker(observe = observePageLifecycle) {
  let observer = null;
  return {
    set(page, device) {
      observer?.dispose?.();
      observer = observe(page, device);
      return observer;
    },
    snapshot() {
      return observer?.snapshot() ?? null;
    },
    dispose() {
      observer?.dispose?.();
      observer = null;
    },
    current() {
      return observer;
    },
  };
}

/**
 * Summarize a page-lifecycle snapshot for a failed mobile proof. This is evidence only: it reports whether the CDP target
 * closed or crashed, and what `classifyProcess` decided about the app process, without changing the failure that produced
 * it. The caller must take the snapshot and pidof result BEFORE any intentional teardown: Playwright closes pages and
 * contexts when the Android device is closed, which would otherwise look like a target closure caused by the failure.
 */
export function classifyWebViewTargetClosure(snapshot, { process, raw = null, sampledAt = "unknown" } = {}) {
  const events = Array.isArray(snapshot?.events) ? snapshot.events : [];
  const types = events.map(({ type }) => type);
  const pageIsClosed = snapshot?.pageIsClosed === true;
  const processState = process?.state ?? "unknown";
  return {
    sampledAt,
    pageIsClosed: snapshot?.pageIsClosed ?? null,
    pageClosed: types.includes("page-close"),
    contextClosed: types.includes("context-close"),
    pageCrashed: types.includes("page-crash"),
    // The direct state catches a page that closed before an observer could record the event; it does not claim the
    // event was seen, and a crash stays distinguishable because it has no closed state of its own.
    targetClosed: pageIsClosed || types.includes("page-close") || types.includes("context-close"),
    targetUnavailable: pageIsClosed || types.includes("page-close") || types.includes("context-close") || types.includes("page-crash"),
    lastUrl: snapshot?.pageUrl ?? null,
    appProcessState: processState,
    appPidAtFailure: processState === "running" ? process.pid ?? null : null,
    pidofRaw: raw === null ? null : { exitCode: raw.status ?? null, stdout: raw.stdout ?? null, stderr: raw.stderr ?? null },
    eventTypes: types,
  };
}
