const updateCommandId = "editor.applyUpdate";
const updateMessageTimeoutMs = 10_000;
export const editorUpdateCheckIntervalMs = 5 * 60 * 1_000;

interface UpdateCommand {
  id: string;
  category: "Help";
  label: string;
  description: string;
  run(): void;
}

interface EditorUpdateHooks {
  hasUnsavedWork(): boolean;
  waitForPendingWrites(): Promise<void>;
  registerCommand(command: UpdateCommand): () => void;
  executeCommand(id: string): unknown;
}

interface WorkerReply {
  type: string;
  reason?: string;
}

type UpdatePhase = "waiting" | "preparing" | "activating" | "reload" | null;

/** Register the browser editor's explicit, loss-safe service-worker update action. */
export function registerEditorUpdateLifecycle(hooks: EditorUpdateHooks): void {
  if (!("serviceWorker" in navigator)) return;

  const notice = document.getElementById("editor-update-notice")!;
  const message = document.getElementById("editor-update-message")!;
  const button = document.getElementById("editor-update-button") as HTMLButtonElement;
  let registration: ServiceWorkerRegistration | null = null;
  let waitingWorker: ServiceWorker | null = null;
  let activationTarget: ServiceWorker | null = null;
  let phase: UpdatePhase = null;
  let busy = false;
  let unregisterUpdateCommand: (() => void) | null = null;

  function refreshButton(): void {
    notice.hidden = phase === null;
    button.hidden = phase === null;
    button.disabled = busy || phase === "preparing" || phase === "activating";
    button.textContent = phase === "reload" ? "Reload editor" : "Prepare editor update";
    if (phase === null) {
      message.textContent = "";
      unregisterUpdateCommand?.();
      unregisterUpdateCommand = null;
      return;
    }
    if (unregisterUpdateCommand === null) {
      unregisterUpdateCommand = hooks.registerCommand({
        id: updateCommandId,
        category: "Help",
        label: "Update editor",
        description: "Check a waiting editor update, then install and reload it when requested.",
        run: () => {
          if (phase === "waiting") void prepareUpdate();
          else if (phase === "reload") void reloadEditor();
        },
      });
    }
  }

  function setPhase(next: UpdatePhase, nextMessage: string): void {
    phase = next;
    message.textContent = nextMessage;
    refreshButton();
  }

  function messageWorker(worker: ServiceWorker, type: string, onSent?: () => void): Promise<WorkerReply> {
    let resolveReply!: (reply: WorkerReply) => void;
    let rejectReply!: (reason?: unknown) => void;
    const promise = new Promise<WorkerReply>((resolve, reject) => {
      resolveReply = resolve;
      rejectReply = reject;
    });
    const channel = new MessageChannel();
    const timeout = window.setTimeout(() => {
      channel.port1.close();
      rejectReply(new Error("The waiting editor worker did not respond."));
    }, updateMessageTimeoutMs);
    channel.port1.onmessage = (event: MessageEvent<WorkerReply>) => {
      window.clearTimeout(timeout);
      channel.port1.close();
      resolveReply(event.data);
    };
    channel.port1.onmessageerror = () => {
      window.clearTimeout(timeout);
      channel.port1.close();
      rejectReply(new Error("The waiting editor worker returned an unreadable response."));
    };
    try {
      worker.postMessage({ type }, [channel.port2]);
      onSent?.();
    } catch (error) {
      window.clearTimeout(timeout);
      channel.port1.close();
      channel.port2.close();
      rejectReply(error);
    }
    return promise;
  }

  async function prepareUpdate(): Promise<void> {
    if (busy || phase !== "waiting") return;
    const worker = registration?.waiting;
    if (worker === null || worker === undefined || worker !== waitingWorker) {
      waitingWorker = registration?.waiting ?? null;
      setPhase(waitingWorker === null ? null : "waiting", "A newer editor update is available. Prepare it when your work is saved.");
      return;
    }

    busy = true;
    refreshButton();
    try {
      await hooks.waitForPendingWrites();
      if (hooks.hasUnsavedWork()) {
        setPhase("waiting", "Save, finish, or discard pending editor changes before preparing this update.");
        return;
      }
      if (registration?.waiting !== worker) {
        waitingWorker = registration?.waiting ?? null;
        setPhase(waitingWorker === null ? null : "waiting", "The available update changed. Try again when it is ready.");
        return;
      }

      activationTarget = worker;
      setPhase("preparing", "Checking that this is the only open editor window.");
      const response = await messageWorker(worker, "CHECK_EDITOR_UPDATE");
      if (response.type === "EDITOR_UPDATE_BLOCKED") {
        activationTarget = null;
        setPhase("waiting", "Close other editor windows before preparing this update.");
        return;
      }
      if (response.type !== "EDITOR_UPDATE_READY") {
        activationTarget = null;
        setPhase("waiting", "The update could not be prepared. Your current editor remains open; try again later.");
        console.warn("The editor update worker did not accept preparation.", response);
        return;
      }
      setPhase("reload", "The update is ready. Choose Reload editor to activate it and reload this tab.");
    } catch (error) {
      activationTarget = null;
      setPhase("waiting", "The update could not be prepared. Your current editor remains open; try again later.");
      console.warn("The editor update could not be prepared.", error);
    } finally {
      busy = false;
      refreshButton();
    }
  }

  let activationReloadRequested = false;
  let reloadStarted = false;

  function releaseUpdateLock(): void {
    document.documentElement.inert = false;
    document.documentElement.removeAttribute("aria-busy");
  }

  function abandonActivation(worker: ServiceWorker): void {
    if (activationTarget !== worker) return;
    activationTarget = null;
    activationReloadRequested = false;
    reloadStarted = false;
    releaseUpdateLock();
    const replacement = registration?.waiting ?? null;
    waitingWorker = replacement;
    if (replacement === null) setPhase(null, "");
    else setPhase("waiting", "An editor update is available. Your current work stays open until you choose to apply it.");
  }

  function reloadAfterActivation(worker: ServiceWorker): void {
    if (!activationReloadRequested || reloadStarted || worker !== activationTarget
      || worker.state !== "activated" || registration?.active !== worker) return;
    reloadStarted = true;
    window.location.reload();
  }

  function waitForActivation(worker: ServiceWorker): Promise<void> {
    if (worker.state === "activated" && registration?.active === worker) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        worker.removeEventListener("statechange", check);
        reject(new Error("The editor update did not activate in time."));
      }, updateMessageTimeoutMs);
      const check = (): void => {
        if (worker.state === "activated" && registration?.active === worker) {
          window.clearTimeout(timeout);
          worker.removeEventListener("statechange", check);
          resolve();
        } else if (worker.state === "redundant") {
          window.clearTimeout(timeout);
          worker.removeEventListener("statechange", check);
          reject(new Error("The editor update worker became redundant."));
        }
      };
      worker.addEventListener("statechange", check);
      check();
    });
  }

  async function reloadEditor(): Promise<void> {
    if (busy || phase !== "reload" || activationTarget === null || registration === null) return;
    const worker = activationTarget;
    if (registration.waiting !== worker) {
      waitingWorker = registration.waiting;
      activationTarget = null;
      setPhase(waitingWorker === null ? null : "waiting", "The available update changed. Prepare it again before reloading.");
      return;
    }

    busy = true;
    document.documentElement.inert = true;
    document.documentElement.setAttribute("aria-busy", "true");
    refreshButton();
    activationReloadRequested = true;
    reloadStarted = false;
    let activationRequestSent = false;
    try {
      await hooks.waitForPendingWrites();
      if (hooks.hasUnsavedWork()) {
        activationReloadRequested = false;
        releaseUpdateLock();
        setPhase("reload", "Save, finish, or discard pending editor changes before updating.");
        return;
      }
      if (registration.waiting !== worker) {
        activationReloadRequested = false;
        releaseUpdateLock();
        waitingWorker = registration.waiting;
        activationTarget = null;
        setPhase(waitingWorker === null ? null : "waiting", "The available update changed. Prepare it again before reloading.");
        return;
      }

      setPhase("activating", "Installing the update and reloading this tab.");
      const response = await messageWorker(worker, "ACTIVATE_EDITOR_UPDATE", () => { activationRequestSent = true; });
      if (response.type === "EDITOR_UPDATE_BLOCKED") {
        activationReloadRequested = false;
        releaseUpdateLock();
        activationTarget = null;
        setPhase("waiting", "Close other editor windows before updating.");
        return;
      }
      if (response.type !== "EDITOR_UPDATE_ACCEPTED") {
        activationReloadRequested = false;
        releaseUpdateLock();
        setPhase("reload", "The update could not be activated. Your current editor remains open; try again later.");
        console.warn("The editor update worker did not accept activation.", response);
        return;
      }

      await waitForActivation(worker);
      reloadAfterActivation(worker);
    } catch (error) {
      if (worker.state === "activated" && registration.active === worker) {
        reloadAfterActivation(worker);
      } else if (activationRequestSent && worker.state !== "redundant") {
        setPhase("activating", "Update activation is still finishing. This tab will reload as soon as it is ready.");
      } else if (worker.state === "redundant") {
        abandonActivation(worker);
      } else {
        activationReloadRequested = false;
        releaseUpdateLock();
        setPhase("reload", "The update could not be confirmed. Your current editor remains open; try again later.");
      }
      console.warn("Could not safely update and reload the editor.", error);
    } finally {
      busy = false;
      refreshButton();
    }
  }

  function setWaitingWorker(worker: ServiceWorker): void {
    if (waitingWorker === worker) return;
    waitingWorker = worker;
    const activationIsPending = activationReloadRequested
      && activationTarget !== null
      && activationTarget.state !== "redundant";
    if (!activationIsPending) {
      activationTarget = null;
      setPhase("waiting", "An editor update is available. Your current work stays open until you choose to apply it.");
    }
    worker.addEventListener("statechange", () => {
      if (worker === activationTarget && worker.state === "activated" && registration?.active === worker) {
        reloadAfterActivation(worker);
      } else if (worker === activationTarget && worker.state === "redundant") {
        abandonActivation(worker);
      } else if (worker === waitingWorker && worker.state === "redundant") {
        const replacement = registration?.waiting ?? null;
        waitingWorker = null;
        if (replacement === null) setPhase(null, "");
        else setWaitingWorker(replacement);
      }
    });
  }

  function observeInstallingWorker(): void {
    const worker = registration?.installing;
    const hadActiveWorker = registration?.active !== null && registration?.active !== undefined;
    if (worker === null || worker === undefined || !hadActiveWorker) return;
    worker.addEventListener("statechange", () => {
      if (worker.state === "installed" && registration?.waiting === worker) setWaitingWorker(worker);
    });
  }

  let updateCheckInFlight = false;

  async function checkForUpdate(): Promise<void> {
    if (registration === null || updateCheckInFlight) return;
    updateCheckInFlight = true;
    try {
      const active = registration.active;
      if (registration.installing === null && registration.waiting === null
        && active !== null && navigator.serviceWorker.controller === active) {
        await messageWorker(active, "CLEANUP_EDITOR_CACHES");
      }
      await registration.update();
    } catch (error) {
      console.warn("Could not check for editor updates.", error);
    } finally {
      updateCheckInFlight = false;
    }
  }

  const checkForUpdateIfVisible = (): void => {
    if (document.visibilityState === "visible") void checkForUpdate();
  };
  const onPageHide = (): void => {
    window.clearInterval(periodicCheck);
    window.removeEventListener("focus", checkForUpdateIfVisible);
    document.removeEventListener("visibilitychange", checkForUpdateIfVisible);
    if (unregisterUpdateCommand !== null) unregisterUpdateCommand();
    unregisterUpdateCommand = null;
  };
  button.addEventListener("click", () => hooks.executeCommand(updateCommandId));
  const periodicCheck = window.setInterval(checkForUpdateIfVisible, editorUpdateCheckIntervalMs);
  window.addEventListener("pagehide", onPageHide, { once: true });
  void navigator.serviceWorker.register("./service-worker.js").then((registered) => {
    registration = registered;
    registration.addEventListener("updatefound", observeInstallingWorker);
    observeInstallingWorker();
    if (registration.waiting !== null) setWaitingWorker(registration.waiting);
    void checkForUpdate();
    window.addEventListener("focus", checkForUpdateIfVisible);
    document.addEventListener("visibilitychange", checkForUpdateIfVisible);
  }).catch((error: unknown) => {
    console.warn("The editor could not prepare its offline shell.", error);
  });
}
