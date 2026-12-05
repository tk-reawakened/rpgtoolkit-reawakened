import { isOwnedDesktopBootstrapDocument, safeDesktopUrl } from "./startup-diagnostics.mjs";

const OWNER_EXPRESSION = `(() => {
  const electron = process.mainModule.require("electron");
  return {
    pid: process.pid,
    userDataDirectory: electron.app.getPath("userData"),
    windows: electron.BrowserWindow.getAllWindows().map(window => ({
      webContentsId: window.webContents.id,
      visible: window.isVisible(),
    })),
  };
})()`;

export async function runDeferredDesktopStartup({
  debuggerTransport,
  pageTransport,
  launchPid,
  userDataDirectory,
  expectedUrl,
  audio,
  evaluatePage,
  sleep,
  installObserver,
  bindDocument,
  startupFailure,
}) {
  try {
    if (audio === null) throw new Error("desktop SF3 proof did not prepare its observer before the player’s first navigation");
    const ownerResult = await debuggerTransport.send("Runtime.evaluate", {
      expression: OWNER_EXPRESSION,
      returnByValue: true,
    });
    const owner = ownerResult.result.value;
    const window = Array.isArray(owner?.windows) && owner.windows.length === 1 ? owner.windows[0] : null;
    const ownerIdentity = {
      pidMatches: owner?.pid === launchPid,
      profileMatches: owner?.userDataDirectory === userDataDirectory,
      webContentsId: window?.webContentsId ?? null,
      initiallyHidden: window?.visible === false,
    };
    if (!ownerIdentity.pidMatches || !ownerIdentity.profileMatches
      || !Number.isSafeInteger(ownerIdentity.webContentsId) || !ownerIdentity.initiallyHidden) {
      throw new Error(`deferred player ownership mismatch: ${JSON.stringify(ownerIdentity)}`);
    }

    let bootstrapPage = null;
    for (let poll = 0; poll < 80; poll += 1) {
      bootstrapPage = await evaluatePage(`({ href: location.href, readyState: document.readyState, bootstrap: window.__tkrDesktopBootstrap ?? null })`);
      if (isOwnedDesktopBootstrapDocument(bootstrapPage, owner.pid, ownerIdentity.webContentsId)) break;
      await sleep(50);
    }
    if (!isOwnedDesktopBootstrapDocument(bootstrapPage, owner.pid, ownerIdentity.webContentsId)) {
      throw new Error(`deferred bootstrap mismatch: ${JSON.stringify({
        href: safeDesktopUrl(bootstrapPage?.href),
        readyState: bootstrapPage?.readyState ?? null,
        bootstrapPresent: bootstrapPage?.bootstrap !== null && bootstrapPage?.bootstrap !== undefined,
        processMatches: bootstrapPage?.bootstrap?.processId === owner.pid,
        webContentsMatches: bootstrapPage?.bootstrap?.webContentsId === ownerIdentity.webContentsId,
      })}`);
    }

    audio.proofDocumentToken = await installObserver(pageTransport, audio);
    const navigationAcknowledgement = await pageTransport.send("Page.navigate", { url: expectedUrl });
    if (navigationAcknowledgement.errorText !== undefined || typeof navigationAcknowledgement.frameId !== "string") {
      throw new Error(`CDP navigation acknowledgement rejected: ${JSON.stringify({
        ...ownerIdentity,
        frameId: navigationAcknowledgement.frameId ?? null,
        errorText: navigationAcknowledgement.errorText ?? null,
      })}`);
    }
    const documentContext = await bindDocument(pageTransport, navigationAcknowledgement, audio, evaluatePage, sleep);
    const presentation = await debuggerTransport.send("Runtime.evaluate", {
      expression: `(() => {
        const { BrowserWindow } = process.mainModule.require("electron");
        const window = BrowserWindow.getAllWindows().find(w => w.webContents.id === ${ownerIdentity.webContentsId});
        if (!window || window.isVisible() || window.webContents.getURL() !== ${JSON.stringify(expectedUrl)}) return false;
        window.show();
        return window.isVisible();
      })()`,
      returnByValue: true,
    });
    if (presentation.result?.value !== true) throw new Error("the owned hidden game window could not be presented");
    return { owner, navigationAcknowledgement, documentContext };
  } catch (error) {
    if (error?.name === "DesktopStartupError") throw error;
    throw await startupFailure("deferred navigation ownership/bootstrap/instrumentation failed", error);
  }
}
