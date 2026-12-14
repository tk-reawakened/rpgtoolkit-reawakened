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

type UpdatePhase = "waiting" | "ready" | null;

/** Register the browser editor's explicit, loss-safe service-worker update action. */
export function registerEditorUpdateLifecycle(hooks: EditorUpdateHooks): void {
  if (!("serviceWorker" in navigator)) return;

  const notice = document.getElementById("editor-update-notice")!;
  const message = document.getElementById("editor-update-message")!;
  const button = document.getElementById("editor-update-button") as HTMLButtonElement;
  let registration: ServiceWorkerRegistration | null = null;
  let waitingWorker: ServiceWorker | null = null;
  let phase: UpdatePhase = null;
  let busy = false;
  let unregisterUpdateCommand: (() => void) | null = null;

  function refreshButton(): void {
    notice.hidden = phase === null;
    button.hidden = phase === null;
    button.disabled = busy;
    button.textContent = phase === "ready" ? "Check this tab" : "Prepare editor update";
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
        description: "Check this editor tab, then close all editor windows to apply the waiting update.",
        run: () => {
          if (phase === "waiting" || phase === "ready") void prepareUpdate();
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
    if (busy || (phase !== "waiting" && phase !== "ready")) return;
    const worker = registration?.waiting;
    if (worker === null || worker === undefined || worker !== waitingWorker || worker.state !== "installed") {
      waitingWorker = registration?.waiting ?? null;
      setPhase(
        waitingWorker === null ? null : "waiting",
        "An editor update is waiting, but this tab still runs the old shell. Save your work, close all editor tabs, then reopen. If this notice returns, close the editor again and retry while the browser finishes activating the update.",
      );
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
      if (registration?.waiting !== worker || worker.state !== "installed") {
        waitingWorker = registration?.waiting ?? null;
        setPhase(waitingWorker === null ? null : "waiting", "The available update changed. Check again when it is ready.");
        return;
      }

      setPhase(
        "ready",
        "This tab has no pending work. Save work in every other editor tab, close all editor windows, then reopen the editor. The browser activates this update after the last old editor window closes. If the old-shell update notice returns, close all editor tabs and reopen again after activation finishes.",
      );
    } catch (error) {
      setPhase("waiting", "The update could not be checked. Your editor remains open; try again later.");
      console.warn("The editor update could not be checked safely.", error);
    } finally {
      busy = false;
      refreshButton();
    }
  }

  function setWaitingWorker(worker: ServiceWorker | null): void {
    if (waitingWorker === worker) return;
    waitingWorker = worker;
    if (worker === null) {
      setPhase(null, "");
      return;
    }
    setPhase(
      "waiting",
      "An editor update is waiting, but this tab still runs the old shell. Save your work, close all editor tabs, then reopen. If this notice returns, close the editor again and retry while the browser finishes activating the update.",
    );
    worker.addEventListener("statechange", () => {
      if (worker === waitingWorker && worker.state === "activated" && registration?.active === worker) {
        setWaitingWorker(null);
      } else if (worker === waitingWorker && worker.state === "redundant") {
        setWaitingWorker(registration?.waiting ?? null);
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
      setWaitingWorker(registration.waiting);
    } catch (error) {
      console.warn("Could not check for editor updates.", error);
    } finally {
      updateCheckInFlight = false;
    }
  }

  const checkForUpdateIfVisible = (): void => {
    if (document.visibilityState === "visible") void checkForUpdate();
  };
  const onPageHide = (event: PageTransitionEvent): void => {
    if (event.persisted) return;
    window.clearInterval(periodicCheck);
    window.removeEventListener("focus", checkForUpdateIfVisible);
    document.removeEventListener("visibilitychange", checkForUpdateIfVisible);
    window.removeEventListener("pageshow", onPageShow);
    if (unregisterUpdateCommand !== null) unregisterUpdateCommand();
    unregisterUpdateCommand = null;
  };
  const onPageShow = (event: PageTransitionEvent): void => {
    if (event.persisted) checkForUpdateIfVisible();
  };
  button.addEventListener("click", () => hooks.executeCommand(updateCommandId));
  const periodicCheck = window.setInterval(checkForUpdateIfVisible, editorUpdateCheckIntervalMs);
  window.addEventListener("pagehide", onPageHide);
  window.addEventListener("pageshow", onPageShow);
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
