const vscode = require("vscode");
const proofSecret = "__TKR_PROOF_SECRET__";
let autosaveOffGate;
let releaseAutosaveOff;
let lastRunHandle;
let runHandlePanel;
let lastStopHash = null;

function activate(context) {
  console.info("[vscode-web-proof-probe] activated");
  const filesystem = new PersistentFileSystem();
  context.subscriptions.push(vscode.workspace.registerFileSystemProvider("tkr-testfs", filesystem, { isCaseSensitive: true }));
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left);
  context.subscriptions.push(status);
  const report = (text) => { status.text = text; status.show(); };
  const visualEditorProofPath = "/Game/Example/Prg/start.prg";
  const visualEditorStatePath = "__tkr-visual-events-editor-state.json";
  const isVisualEditorProofDocument = (document) =>
    document.uri.scheme === "tkr-testfs" && document.uri.path.toLowerCase() === visualEditorProofPath.toLowerCase();
  let visualEditorStateCapture = 0;
  let visualEditorStateCaptureEnabled = false;
  let pendingVisualEditorState;
  let writingVisualEditorState = false;
  const captureVisualEditorState = (activeEditor) => {
    if (!visualEditorStateCaptureEnabled) return;
    const workspace = vscode.workspace.workspaceFolders?.[0];
    if (workspace === undefined) return;
    const visibleEditor = vscode.window.visibleTextEditors.find((editor) => isVisualEditorProofDocument(editor.document));
    const nativeEditor = activeEditor !== undefined && isVisualEditorProofDocument(activeEditor.document) ? activeEditor : undefined;
    if (nativeEditor === undefined && visibleEditor === undefined) return;
    const stateFor = (editor) => editor === undefined ? null : {
      uri: editor.document.uri.toString(),
      line: editor.selection.active.line + 1,
      column: editor.selection.active.character + 1,
      version: editor.document.version,
      dirty: editor.document.isDirty,
      lineCount: editor.document.lineCount,
    };
    const activeState = stateFor(nativeEditor);
    pendingVisualEditorState = {
      capture: ++visualEditorStateCapture,
      uri: activeState?.uri ?? null,
      line: activeState?.line ?? null,
      column: activeState?.column ?? null,
      version: activeState?.version ?? null,
      dirty: activeState?.dirty ?? null,
      lineCount: activeState?.lineCount ?? null,
      visible: stateFor(visibleEditor),
    };
    void writeVisualEditorState();
  };
  const writeVisualEditorState = async () => {
    if (writingVisualEditorState) return;
    writingVisualEditorState = true;
    try {
      while (pendingVisualEditorState !== undefined) {
        const state = pendingVisualEditorState;
        pendingVisualEditorState = undefined;
        const workspace = vscode.workspace.workspaceFolders?.[0];
        if (workspace === undefined) return;
        await vscode.workspace.fs.writeFile(
          vscode.Uri.joinPath(workspace.uri, visualEditorStatePath),
          new TextEncoder().encode(JSON.stringify(state)),
        );
      }
    } catch (error) {
      console.error("[vscode-web-proof-probe] native editor state capture failed", error);
    } finally {
      writingVisualEditorState = false;
      if (pendingVisualEditorState !== undefined) void writeVisualEditorState();
    }
  };
  context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor((editor) => captureVisualEditorState(editor)));
  context.subscriptions.push(vscode.window.onDidChangeTextEditorSelection(() => captureVisualEditorState(vscode.window.activeTextEditor)));
  context.subscriptions.push(vscode.workspace.onDidChangeTextDocument((event) => {
    if (isVisualEditorProofDocument(event.document)) captureVisualEditorState(vscode.window.activeTextEditor);
  }));
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.startVisualEditorStateCapture", () => {
    visualEditorStateCaptureEnabled = true;
  }));
  const startupThemeName = vscode.workspace.getConfiguration("workbench").get("colorTheme");
  const startupThemeKind = ["unknown", "light", "dark", "high-contrast-dark", "high-contrast-light"][vscode.window.activeColorTheme.kind] ?? "unknown";
  let designInfoStatus;
  const getDesignInfo = () => {
    const theme = vscode.window.activeColorTheme;
    const themeName = vscode.workspace.getConfiguration("workbench").get("colorTheme");
    const themeKind = ["unknown", "light", "dark", "high-contrast-dark", "high-contrast-light"][theme.kind] ?? "unknown";
    return { vscodeVersion: vscode.version, themeName, themeKind, initialThemeName: startupThemeName, initialThemeKind: startupThemeKind };
  };
  const publishDesignInfo = () => {
    if (designInfoStatus === undefined) {
      designInfoStatus = vscode.window.createStatusBarItem("tkr.editorWebProof.designInfo", vscode.StatusBarAlignment.Left, 99);
      context.subscriptions.push(designInfoStatus);
    }
    const info = getDesignInfo();
    designInfoStatus.text = `TKR design · ${info.themeName} · ${info.themeKind}`;
    designInfoStatus.tooltip = JSON.stringify(info);
    designInfoStatus.show();
  };
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.getDesignInfo", getDesignInfo));
  context.subscriptions.push(vscode.window.onDidChangeActiveColorTheme(publishDesignInfo));
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration("workbench.colorTheme")) publishDesignInfo();
  }));
  const publishRunHandle = (handle) => {
    lastRunHandle = handle;
    if (runHandlePanel === undefined) {
      const nonce = crypto.randomUUID().replace(/-/g, "");
      runHandlePanel = vscode.window.createWebviewPanel("tkr.editorWebProof.runHandle", "Run Handle Proof",
        vscode.ViewColumn.Beside, { enableScripts: true, enableCommandUris: ["tkr.editorWebProof.stopRunHandle"] });
      runHandlePanel.onDidDispose(() => { runHandlePanel = undefined; });
      runHandlePanel.webview.html = `<!doctype html><html><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}';"></head><body><pre id="tkr-run-handle-snapshot"></pre><pre id="tkr-run-handle-status"></pre><pre id="tkr-run-handle-stopped-hash"></pre><a id="tkr-stop-run-handle" href="command:tkr.editorWebProof.stopRunHandle">Stop run</a><script nonce="${nonce}">window.addEventListener("message", event => { document.querySelector("#tkr-run-handle-snapshot").textContent = JSON.stringify(event.data.snapshot); document.querySelector("#tkr-run-handle-status").textContent = JSON.stringify(event.data.status); document.querySelector("#tkr-run-handle-stopped-hash").textContent = JSON.stringify(event.data.stoppedHash); });</script></body></html>`;
      context.subscriptions.push(runHandlePanel);
    }
    renderRunHandle();
  };
  const renderRunHandle = () => {
    if (runHandlePanel === undefined || lastRunHandle === undefined) return;
    void runHandlePanel.webview.postMessage({ snapshot: lastRunHandle.snapshot, status: lastRunHandle.status(), stoppedHash: lastStopHash });
  };
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.stopRunHandle", () => {
    lastStopHash = lastRunHandle?.snapshot.stateHash ?? null;
    lastRunHandle?.stop();
  }));
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.openProjectFile", async () => {
    // Keep the prompt open when focus moves: an open scene webview refreshing in the background can take focus, and a
    // prompt that closed on focus loss returned no path, so the command opened nothing and the proof waited for a tab
    // that never came (#3685, #3400).
    const path = await vscode.window.showInputBox({ prompt: "Workspace-relative proof file path", ignoreFocusOut: true });
    if (path === undefined) {
      console.error("[vscode-web-proof-probe] the proof file path prompt was dismissed; nothing was opened");
      return;
    }
    // A just-opened window resolves its workspace folders after this command's input box; wait for that rather than
    // racing the custom filesystem provider's registration, which opens nothing and then fails a later frame assertion.
    let workspace = vscode.workspace.workspaceFolders?.[0];
    const deadline = Date.now() + 15_000;
    while (workspace === undefined && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      workspace = vscode.workspace.workspaceFolders?.[0];
    }
    if (workspace === undefined) throw new Error("The proof workspace is not open");
    // A leading slash names an absolute path in the same filesystem, so a proof can open a file in a second workspace
    // folder (for example a project the New project wizard just added) without depending on folder order.
    const target = path.startsWith("/") ? workspace.uri.with({ path }) : vscode.Uri.joinPath(workspace.uri, ...path.split("/"));
    await vscode.commands.executeCommand("vscode.open", target, { preview: false });
  }));
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.openScriptMultiRoot", async () => {
    const root = vscode.workspace.workspaceFolders?.[0]?.uri;
    if (root === undefined) throw new Error("The proof workspace is not open");
    const uri = vscode.Uri.joinPath(root, "script-review.code-workspace");
    const content = {
      folders: [{ path: "Main", name: "Proof first folder" }, { path: "Game 100%", name: "Proof reviewed folder" }],
      // Select the main through the real picker after reopening. Pre-seeding that same value can
      // make the picker a no-op even when the virtual workspace's settings have not loaded.
      settings: { "files.autoSave": "off" },
    };
    await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(JSON.stringify(content)));
    await vscode.commands.executeCommand("vscode.openFolder", uri, { forceReuseWindow: true });
  }));
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.openJournalOnlyWorkspace", async () => {
    const root = vscode.workspace.workspaceFolders?.[0]?.uri;
    if (root === undefined) throw new Error("The proof workspace is not open");
    const uri = vscode.Uri.joinPath(root, `.tkr-journal-only-${crypto.randomUUID()}.code-workspace`);
    const content = { folders: [{ uri: root.toString(), name: "Journal-only proof root" }] };
    await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(JSON.stringify(content)));
    await vscode.commands.executeCommand("vscode.openFolder", uri, { forceNewWindow: true });
  }));
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.armScriptProjectSetting", () => {
    const first = vscode.workspace.workspaceFolders?.[0];
    const reviewed = vscode.workspace.workspaceFolders?.find((folder) => folder.name === "Proof reviewed folder");
    if (first === undefined || reviewed === undefined) throw new Error("The multi-root proof workspace is not open");
    // Hold the real settings update until the user has reached the native workspace-folder picker.
    void vscode.workspace.fs.readFile(vscode.Uri.joinPath(first.uri, "__tkr_script_project_setting")).then(() => {
      const main = vscode.Uri.joinPath(reviewed.uri, "Main", "review-modern.gam");
      return vscode.workspace.getConfiguration("rpgcode", first.uri).update("project", main.toString(), vscode.ConfigurationTarget.Workspace);
    }).catch((error) => vscode.window.showErrorMessage(String(error)));
  }));
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.armScriptFolderRemoval", () => {
    const first = vscode.workspace.workspaceFolders?.[0];
    const reviewed = vscode.workspace.workspaceFolders?.find((folder) => folder.name === "Proof reviewed folder");
    if (first === undefined || reviewed === undefined || reviewed.index === 0) throw new Error("The multi-root proof workspace is not open");
    // The proof runner holds this read until the real checkpoint dialog is showing. No editor state is injected.
    void vscode.workspace.fs.readFile(vscode.Uri.joinPath(first.uri, "__tkr_remove_script_folder")).then(() => {
      if (!vscode.workspace.updateWorkspaceFolders(reviewed.index, 1)) throw new Error("VS Code refused to remove the proof workspace folder");
    }).catch((error) => vscode.window.showErrorMessage(String(error)));
  }));
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.saveAll", async () => {
    console.info("[vscode-web-proof-probe] invoking VS Code's native Save All command");
    await vscode.commands.executeCommand("workbench.action.files.saveAll");
  }));
  // The bridge has no OS watcher. Deliver the external backing-file change through the provider's real event.
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.notifySceneImageChanged", () => {
    const root = vscode.workspace.workspaceFolders?.[0]?.uri;
    if (root === undefined) throw new Error("The proof workspace is not open");
    filesystem.emitter.fire([{ type: vscode.FileChangeType.Changed, uri: vscode.Uri.joinPath(root, "Tiles", "roles-sheet.png") }]);
  }));
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.failSaves", () => { filesystem.failSaves = true; }));
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.allowSaves", () => { filesystem.failSaves = false; }));
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.failBoardUpgradeCopyWrites", () => { filesystem.failBoardUpgradeCopyWrites = true; }));
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.allowBoardUpgradeCopyWrites", () => { filesystem.failBoardUpgradeCopyWrites = false; }));
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.pauseProgramRead", () => {
    filesystem.pauseProgramRead = () => report("Fixture read paused");
  }));
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.resumeProgramRead", () => filesystem.resumeProgramRead?.()));
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.runExampleGame", async () => {
    const workspace = vscode.workspace.workspaceFolders?.[0];
    if (workspace === undefined) throw new Error("The proof workspace is not open");
    await vscode.commands.executeCommand("tkr.runGame",
      vscode.Uri.joinPath(workspace.uri, "Main", "example.gam"),
      vscode.Uri.joinPath(workspace.uri, "Game", "Example"));
  }));
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.runExampleProgram", async () => {
    const workspace = vscode.workspace.workspaceFolders?.[0];
    if (workspace === undefined) throw new Error("The proof workspace is not open");
    report("Program launch pending");
    const result = await vscode.commands.executeCommand("tkr.testProgram", workspace.uri, {
      kind: "program", main: "Main/example.gam", projectFolder: "Game/Example",
      program: "Game/Example/Prg/start.prg",
      fixture: { id: "VS Code proof", font: "Liberation Sans", fontSize: 18, windowGraphic: "Game/Example/Bitmap/window.png",
        party: ["Game/Example/Chrs/ada.tem"],
        start: { board: "Game/Example/Boards/village.brd", x: 2, y: 2, layer: 1 } },
    });
    if (result?.ok) {
      publishRunHandle(result.value);
      result.value.onStatus(renderRunHandle);
      report("Program launch accepted");
    } else report(`Program launch refused: ${result?.error?.message ?? "unknown error"}`);
  }));
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.runExampleBoard", async () => {
    const workspace = vscode.workspace.workspaceFolders?.[0];
    if (workspace === undefined) throw new Error("The proof workspace is not open");
    report("Board launch pending");
    const result = await vscode.commands.executeCommand("tkr.startBoard", workspace.uri, {
      kind: "board", main: "Main/example.gam", projectFolder: "Game/Example", seed: 23,
      party: ["Game/Example/Chrs/ada.tem"],
      start: { board: "Game/Example/Boards/village.brd", x: 2, y: 2, layer: 1 },
      expectedFiles: null,
    });
    if (result?.ok) {
      publishRunHandle(result.value);
      result.value.onStatus(renderRunHandle);
      report("Board launch accepted");
    } else report(`Board launch refused: ${result?.error?.message ?? "unknown error"}`);
  }));
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.runBoardUpgradeCopy", async () => {
    const workspace = vscode.workspace.workspaceFolders?.[0];
    if (workspace === undefined) throw new Error("The proof workspace is not open");
    report("Upgraded-copy board launch pending");
    const result = await vscode.commands.executeCommand("tkr.startBoard", workspace.uri, {
      kind: "board", main: "Main/example.gam", projectFolder: "Game/Example", seed: 23,
      party: ["Game/Example/Chrs/ada.tem"],
      start: { board: "Game/Example/Boards/village.pixels.brd", x: 2, y: 2, layer: 1 },
      expectedFiles: null,
    });
    if (result?.ok) {
      publishRunHandle(result.value);
      result.value.onStatus(renderRunHandle);
      report("Upgraded-copy board launch accepted");
    } else report(`Upgraded-copy board launch refused: ${result?.error?.message ?? "unknown error"}`);
  }));
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.runLegacyBoardUpgradeCopy", async () => {
    const workspace = vscode.workspace.workspaceFolders?.[0];
    if (workspace === undefined) throw new Error("The proof workspace is not open");
    report("Legacy upgraded-copy board launch pending");
    const result = await vscode.commands.executeCommand("tkr.startBoard", workspace.uri, {
      kind: "board", main: "Main/example.gam", projectFolder: "Game/Example", seed: 23,
      party: ["Game/Example/Chrs/ada.tem"],
      start: { board: "Game/Example/Boards/red.upgraded.brd", x: 2, y: 2, layer: 1 },
      expectedFiles: null,
    });
    if (result?.ok) {
      publishRunHandle(result.value);
      result.value.onStatus(renderRunHandle);
      report("Legacy upgraded-copy board launch accepted");
    } else report(`Legacy upgraded-copy board launch refused: ${result?.error?.message ?? "unknown error"}`);
  }));
  // Run and Debug (ADR 0037): drive a `tkr` session the way F5, the debug toolbar and the tab's close button do.
  const debugProof = { started: 0, ended: 0, restarts: 0, snapshots: 0 };
  const debugStatus = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left);
  context.subscriptions.push(debugStatus);
  const reportDebug = () => {
    debugStatus.text = `tkr debug: started ${debugProof.started}, ended ${debugProof.ended}, restarts ${debugProof.restarts}, snapshots ${debugProof.snapshots}`;
    debugStatus.show();
  };
  context.subscriptions.push(vscode.debug.onDidStartDebugSession((session) => { if (session.type === "tkr") { debugProof.started += 1; reportDebug(); } }));
  context.subscriptions.push(vscode.debug.onDidTerminateDebugSession((session) => { if (session.type === "tkr") { debugProof.ended += 1; reportDebug(); } }));
  context.subscriptions.push(vscode.debug.registerDebugAdapterTrackerFactory("tkr", {
    createDebugAdapterTracker: () => ({
      onDidSendMessage: (message) => {
        if (message.type === "response" && message.command === "restart" && message.success) debugProof.restarts += 1;
        if (message.type === "event" && message.event === "output" && /^Run snapshot: board launch/.test(message.body?.output ?? "")) debugProof.snapshots += 1;
        reportDebug();
      },
    }),
  }));
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.debugExampleBoard", async () => {
    const workspace = vscode.workspace.workspaceFolders?.[0];
    if (workspace === undefined) throw new Error("The proof workspace is not open");
    const started = await vscode.debug.startDebugging(workspace, {
      type: "tkr", request: "launch", name: "Proof board", kind: "board",
      main: "${workspaceFolder}/Main/example.gam", projectFolder: "Game/Example", seed: 23,
      start: { board: "Game/Example/Boards/village.brd", x: 2, y: 2, layer: 1 }, party: ["Game/Example/Chrs/ada.tem"],
    });
    report(started ? "Debug launch accepted" : "Debug launch refused");
  }));
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.restartDebug", async () => {
    await vscode.commands.executeCommand("workbench.action.debug.restart");
  }));
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.stopDebug", async () => {
    await vscode.debug.stopDebugging(vscode.debug.activeDebugSession);
  }));
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.closeRunningGameTab", async () => {
    const tabs = vscode.window.tabGroups.all.flatMap((group) => group.tabs)
      .filter((tab) => tab.input instanceof vscode.TabInputWebview && /^(Running Game|Testing )/.test(tab.label));
    if (tabs.length !== 1) throw new Error(`Expected one Running Game tab; found ${tabs.length}`);
    await vscode.window.tabGroups.close(tabs[0]);
  }));
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.copyMainFileBytes", async () => {
    console.info("[vscode-web-proof-probe] copy command invoked");
    const workspace = vscode.workspace.workspaceFolders?.[0];
    if (workspace === undefined) throw new Error("The proof workspace is not open");
    const gameFiles = await findGameFiles(workspace.uri);
    console.info(`[vscode-web-proof-probe] discovered ${gameFiles.length} game file(s)`);
    if (gameFiles.length !== 1) throw new Error(`Expected one .gam file in the proof workspace; found ${gameFiles.length}`);
    console.info(`[vscode-web-proof-probe] reading persisted file ${gameFiles[0].toString()}`);
    const bytes = await withTimeout(vscode.workspace.fs.readFile(gameFiles[0]), "workspace.fs.readFile");
    console.info(`[vscode-web-proof-probe] workspace.fs.readFile returned ${bytes.length} bytes`);
    let binary = "";
    for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    const encoded = btoa(binary);
    const id = crypto.randomUUID();
    console.info(`[vscode-web-proof-probe] displaying ${encoded.length} base64 characters in a temporary read-only webview`);
    const reloadCommand = `tkr.editorWebProof.reloadWindow.${id}`;
    const panel = vscode.window.createWebviewPanel(
      "tkr.editorWebProof.persistedBytes",
      `Persisted Main File Bytes #${id}`,
      vscode.ViewColumn.Beside,
      { enableScripts: false, enableCommandUris: [reloadCommand] },
    );
    const reloadRegistration = vscode.commands.registerCommand(reloadCommand, async () => {
      console.info("[vscode-web-proof-probe] requesting native reload");
      let ownedTab;
      for (const group of vscode.window.tabGroups.all) {
        for (const tab of group.tabs) {
          if (!(tab.input instanceof vscode.TabInputWebview) || tab.label !== panel.title) continue;
          if (ownedTab !== undefined) throw new Error("The reload control matched more than one probe tab");
          ownedTab = tab;
        }
      }
      if (ownedTab === undefined || !await vscode.window.tabGroups.close(ownedTab)) {
        throw new Error("The owned reload control tab did not close");
      }
      return vscode.commands.executeCommand("workbench.action.reloadWindow");
    });
    panel.onDidDispose(() => reloadRegistration.dispose());
    context.subscriptions.push(panel, reloadRegistration);
    panel.webview.html = `<!doctype html><html><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none';"></head><body><pre id="tkr-proof-persisted-bytes-${id}">${encoded}</pre><a href="command:${reloadCommand}">Reload workbench</a></body></html>`;
    console.info(`[vscode-web-proof-probe] persisted bytes published in read-only webview #${id}`);
  }));
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.invokePackageCommand", async () => {
    const workspace = vscode.workspace.workspaceFolders?.[0];
    if (workspace === undefined) throw new Error("The proof workspace is not open");
    const gameFiles = await findGameFiles(workspace.uri);
    if (gameFiles.length !== 1) throw new Error(`Expected one .gam file in the proof workspace; found ${gameFiles.length}`);
    await vscode.commands.executeCommand("tkr.packageGame", gameFiles[0], "1.0.0");
  }));
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.writeGameBytes", async (encoded) => {
    const workspace = vscode.workspace.workspaceFolders?.[0];
    if (workspace === undefined) throw new Error("The proof workspace is not open");
    const gameFiles = await findGameFiles(workspace.uri);
    if (gameFiles.length !== 1) throw new Error(`Expected one .gam file in the proof workspace; found ${gameFiles.length}`);
    const bytes = Uint8Array.from(atob(String(encoded)), (character) => character.charCodeAt(0));
    await withTimeout(vscode.workspace.fs.writeFile(gameFiles[0], bytes), "workspace.fs.writeFile");
    console.info(`[vscode-web-proof-probe] wrote ${bytes.length} bytes behind the editor's back`);
  }));
  const setAutosave = (value) => async () => {
    const configuration = vscode.workspace.getConfiguration("files");
    await configuration.update("autoSave", value, vscode.ConfigurationTarget.Workspace);
    if (value === "off" && autosaveOffGate !== undefined) {
      const workspace = vscode.workspace.workspaceFolders?.[0];
      if (workspace === undefined) throw new Error("The proof workspace is not open");
      await vscode.workspace.fs.writeFile(
        vscode.Uri.joinPath(workspace.uri, ".vscode", "tkr-autosave-command-paused"),
        new TextEncoder().encode("off"),
      );
      await autosaveOffGate;
    }
    if (value !== "off") await configuration.update("autoSaveDelay", 1000, vscode.ConfigurationTarget.Workspace);
    const workspace = vscode.workspace.workspaceFolders?.[0];
    if (workspace === undefined) throw new Error("The proof workspace is not open");
    await vscode.workspace.fs.writeFile(
      vscode.Uri.joinPath(workspace.uri, ".vscode", "tkr-autosave-command-complete"),
      new TextEncoder().encode(value),
    );
    console.info(`[vscode-web-proof-probe] files.autoSave=${String(configuration.get("autoSave"))} delay=${String(configuration.get("autoSaveDelay"))}`);
  };
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.enableAutosave", setAutosave("afterDelay")));
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.disableAutosave", setAutosave("off")));
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.pauseAutosaveOff", async () => {
    if (autosaveOffGate === undefined) autosaveOffGate = new Promise((resolve) => { releaseAutosaveOff = resolve; });
    const workspace = vscode.workspace.workspaceFolders?.[0];
    if (workspace === undefined) throw new Error("The proof workspace is not open");
    await vscode.workspace.fs.writeFile(
      vscode.Uri.joinPath(workspace.uri, ".vscode", "tkr-autosave-command-armed"),
      new TextEncoder().encode("off"),
    );
  }));
  context.subscriptions.push(vscode.commands.registerCommand("tkr.editorWebProof.releaseAutosaveOff", async () => {
    releaseAutosaveOff?.();
    releaseAutosaveOff = undefined;
    autosaveOffGate = undefined;
    const workspace = vscode.workspace.workspaceFolders?.[0];
    if (workspace === undefined) throw new Error("The proof workspace is not open");
    await vscode.workspace.fs.writeFile(
      vscode.Uri.joinPath(workspace.uri, ".vscode", "tkr-autosave-command-released"),
      new TextEncoder().encode("off"),
    );
  }));
}
function withTimeout(operation, stage) {
  let timer;
  return Promise.race([
    operation,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${stage} did not complete within 15 seconds`)), 15_000); }),
  ]).finally(() => clearTimeout(timer));
}

async function findGameFiles(directory) {
  const found = [];
  for (const [name, type] of await vscode.workspace.fs.readDirectory(directory)) {
    const child = vscode.Uri.joinPath(directory, name);
    if (type === vscode.FileType.Directory) found.push(...await findGameFiles(child));
    else if (type === vscode.FileType.File && name.toLowerCase().endsWith(".gam") && name !== "__tkr_sentinel.gam") found.push(child);
  }
  return found;
}

module.exports = { activate };
class PersistentFileSystem {
  constructor() {
    this.emitter = new vscode.EventEmitter();
    this.onDidChangeFile = this.emitter.event;
  }

  watch() { return new vscode.Disposable(() => {}); }
  stat(uri) { return this.request(uri, "stat"); }
  readDirectory(uri) { return this.request(uri, "readDirectory"); }
  async readFile(uri) {
    if (this.pauseProgramRead && uri.path.endsWith("/Game/Example/Prg/start.prg")) {
      const notify = this.pauseProgramRead;
      this.pauseProgramRead = undefined;
      await new Promise((resolve) => { this.resumeProgramRead = resolve; notify(); });
      this.resumeProgramRead = undefined;
    }
    const encoded = await this.request(uri, "readFile");
    return Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
  }
  async writeFile(uri, content, options) {
    if (this.failBoardUpgradeCopyWrites && uri.path.endsWith("/village.failed-write.brd")) {
      throw vscode.FileSystemError.NoPermissions("Proof: injected board-copy write failure");
    }
    if (this.failSaves && uri.path.endsWith("/Main/example.gam")) throw vscode.FileSystemError.NoPermissions("Proof: injected save failure");
    let binary = "";
    for (let offset = 0; offset < content.length; offset += 0x8000) binary += String.fromCharCode(...content.subarray(offset, offset + 0x8000));
    const { created } = await this.request(uri, "writeFile", { data: btoa(binary), ...options });
    this.emitter.fire([{ type: created ? vscode.FileChangeType.Created : vscode.FileChangeType.Changed, uri }]);
  }
  async createDirectory(uri) {
    await this.request(uri, "createDirectory");
    this.emitter.fire([{ type: vscode.FileChangeType.Created, uri }]);
  }
  async delete(uri, options) {
    await this.request(uri, "delete", options);
    this.emitter.fire([{ type: vscode.FileChangeType.Deleted, uri }]);
  }
  async rename(oldUri, newUri, options) {
    if (oldUri.authority !== newUri.authority) throw vscode.FileSystemError.NoPermissions("Cross-workspace rename is not permitted");
    await this.request(oldUri, "rename", { destination: newUri.path, ...options });
    this.emitter.fire([{ type: vscode.FileChangeType.Deleted, uri: oldUri }, { type: vscode.FileChangeType.Created, uri: newUri }]);
  }
  async request(uri, op, extra = {}) {
    const match = /^[0-9a-f]{32}\.(\d{1,5})$/.exec(uri.authority);
    if (!match || !/^[0-9a-f]{64}$/.test(proofSecret)) throw vscode.FileSystemError.NoPermissions("Invalid test filesystem credentials");
    // The workbench folder picker appends one separator; the private bridge accepts only canonical path segments.
    const path = (op === "stat" || op === "readDirectory") && uri.path !== "/" ? uri.path.replace(/\/$/, "") : uri.path;
    const response = await fetch(`http://127.0.0.1:${match[1]}/${proofSecret}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op, path, ...extra }),
    });
    const payload = await response.json();
    if (!response.ok) {
      const error = payload.error;
      if (error === "ENOENT") throw vscode.FileSystemError.FileNotFound(uri);
      if (error === "EEXIST") throw vscode.FileSystemError.FileExists(uri);
      if (error === "ENOTDIR") throw vscode.FileSystemError.FileNotADirectory(uri);
      if (error === "EISDIR") throw vscode.FileSystemError.FileIsADirectory(uri);
      if (error === "EACCES" || error === "EPERM") throw vscode.FileSystemError.NoPermissions(uri);
      throw vscode.FileSystemError.Unavailable(payload.message);
    }
    return payload.result;
  }
}
