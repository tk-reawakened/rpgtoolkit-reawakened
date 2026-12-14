const updateCommandId = "editor.applyUpdate";
const updateMessageTimeoutMs = 10_000;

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

type UpdatePhase = "waiting" | "activating" | "reload" | null;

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
    button.disabled = busy || phase === "activating";
    button.textContent = phase === "reload" ? "Reload editor" : "Apply editor update";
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
        description: "Activate a waiting editor update or safely reload after it activates.",
        run: () => {
          if (phase === "waiting") void activateUpdate();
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

  function messageWorker(worker: ServiceWorker, type: string): Promise<WorkerReply> {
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
    } catch (error) {
      window.clearTimeout(timeout);
      channel.port1.close();
      channel.port2.close();
      rejectReply(error);
    }
    return promise;
  }

  async function activateUpdate(): Promise<void> {
    if (busy || phase !== "waiting") return;
    const worker = registration?.waiting;
    if (worker === null || worker === undefined || worker !== waitingWorker) {
      waitingWorker = registration?.waiting ?? null;
      if (waitingWorker === null) {
        setPhase(null, "");
      } else {
        setPhase("waiting", "A newer editor update is available. Apply it when your work is saved.");
      }
      return;
    }

    busy = true;
    refreshButton();
    try {
      await hooks.waitForPendingWrites();
      if (hooks.hasUnsavedWork()) {
        setPhase("waiting", "Save or discard unsaved editor changes before applying this update.");
        return;
      }
      if (registration?.waiting !== worker) {
        waitingWorker = registration?.waiting ?? null;
        setPhase(waitingWorker === null ? null : "waiting", "The available update changed. Try again when it is ready.");
        return;
      }

      activationTarget = worker;
      setPhase("activating", "Checking open editor windows and activating the update. This tab will not reload automatically.");
      const response = await messageWorker(worker, "ACTIVATE_EDITOR_UPDATE");
      if (response.type === "EDITOR_UPDATE_BLOCKED") {
        activationTarget = null;
        setPhase("waiting", "Close other editor windows before applying this update.");
        return;
      }
      if (response.type !== "EDITOR_UPDATE_ACCEPTED") {
        setPhase("waiting", "The update could not be activated. Your current editor remains open; try again later.");
        console.warn("The editor update worker did not accept activation.", response);
        return;
      }
      if (worker.state === "activated" && registration?.active === worker) {
        setPhase("reload", "The update is active. Save or discard any changes, then choose Reload editor when ready.");
      }
    } catch (error) {
      // Keep watching this worker: it may have accepted activation before a response was lost.
      activationTarget = worker;
      if (worker.state === "activated" && registration?.active === worker) {
        setPhase("reload", "The update is active. Save or discard any changes, then choose Reload editor when ready.");
      } else {
        setPhase("waiting", "The update could not be confirmed. Your current editor remains open; try again later.");
      }
      console.warn("The editor update could not be applied.", error);
    } finally {
      busy = false;
      refreshButton();
    }
  }

  async function reloadEditor(): Promise<void> {
    if (busy || phase !== "reload" || activationTarget === null || registration === null) return;
    busy = true;
    refreshButton();
    try {
      await hooks.waitForPendingWrites();
      if (hooks.hasUnsavedWork()) {
        setPhase("reload", "Save or discard unsaved editor changes before reloading to the updated editor.");
        return;
      }
      if (registration.active !== activationTarget) {
        setPhase("activating", "The editor update is still activating. This tab will not reload automatically.");
        return;
      }
      window.location.reload();
    } catch (error) {
      setPhase("reload", "The editor could not confirm that its writes are complete. Your work remains open; try again.");
      console.warn("Could not safely reload the editor for its update.", error);
    } finally {
      busy = false;
      refreshButton();
    }
  }

  function setWaitingWorker(worker: ServiceWorker): void {
    if (waitingWorker === worker) return;
    waitingWorker = worker;
    activationTarget = null;
    setPhase("waiting", "An editor update is available. Your current work stays open until you choose to apply it.");
    worker.addEventListener("statechange", () => {
      if (worker === activationTarget && worker.state === "activated" && registration?.active === worker) {
        setPhase("reload", "The update is active. Save or discard any changes, then choose Reload editor when ready.");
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

  function checkForUpdate(): void {
    if (registration !== null) {
      void registration.update().catch((error: unknown) => {
        console.warn("Could not check for editor updates.", error);
      });
    }
    navigator.serviceWorker.controller?.postMessage({ type: "CLEANUP_EDITOR_CACHES" });
  }

  button.addEventListener("click", () => hooks.executeCommand(updateCommandId));
  void navigator.serviceWorker.register("./service-worker.js").then((registered) => {
    registration = registered;
    registration.addEventListener("updatefound", observeInstallingWorker);
    observeInstallingWorker();
    if (registration.waiting !== null) setWaitingWorker(registration.waiting);
    checkForUpdate();
    window.addEventListener("focus", checkForUpdate);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") checkForUpdate();
    });
  }).catch((error: unknown) => {
    console.warn("The editor could not prepare its offline shell.", error);
  });
}
