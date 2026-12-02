// The extension-host test that runs inside VS Code for the Web (#950; TOOL-8, AD-21).
//
// `@vscode/test-web` loads this module into the web extension host of a real VS Code build,
// with `extensions/rpgcode` installed and the fixture folder open. Everything here drives the
// *real client*: `vscode.debug.startDebugging` launches the extension's inline adapter,
// `vscode.debug.addBreakpoints` is the breakpoint the client sends, and
// `session.customRequest` is the channel an editor uses for a debug request.
//
// Sequencing is event-driven, never timed: the adapter sends the custom DAP event
// `rpgcode.stopped` beside every standard `stopped`, and VS Code forwards custom events to
// extensions, so `awaitStop()` is the deterministic signal that the run has reached a stop.
// The client consumes the standard event, which is why it cannot be waited on from here.
// Every wait has a failure bound (`withTimeout`) so a missing event fails the lane instead of
// hanging it; no wait is a sleep.
//
// The module is bundled for the browser by `tools/vscode-web/build.mjs`, into the served
// extension folder and as CommonJS (the web worker host refuses ES modules).

import * as vscode from "vscode";
import { BinaryReader, MAIN_AUDIO_BUILTIN_TRACKS, loadPackage, newProjectMainFile, readBoard, readMainFile, writeBoard, writeMainFile } from "@tk-reawakened/core";
import { createVscodePlayerHtml } from "@tk-reawakened/host-vscode/testing";
import { installWasmProvenance } from "@tk-reawakened/runner-web/testing";
const EXTENSION_ID = "tk-reawakened.rpgcode-language";
const STOP_EVENT = "rpgcode.stopped";

type Body = Record<string, unknown>;
type Stop = { readonly reason: string; readonly threadId: number; readonly line: number };

console.log("[rpgcode web] test module loaded");

const FAILURE_BOUND_MS = 30_000;

function fail(message: string): never {
  throw new Error(message);
}

function equal(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) fail(`${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

function recordOf(value: unknown): Body {
  return typeof value === "object" && value !== null ? value as Body : {};
}

function log(message: string): void {
  console.log(`[rpgcode web] ${message}`);
}

/** A failure bound around a wait for an event, never a sleep: it rejects when the event never comes. */
function withTimeout<T>(promise: Promise<T>, what: string, ms = FAILURE_BOUND_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no ${what} within ${ms} ms`)), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error: unknown) => { clearTimeout(timer); reject(error); },
    );
  });
}

/** Every `rpgcode.stopped` the adapter sends, in order, as an awaitable queue. */
function stopQueue(): { next(): Promise<Stop>; dispose(): void } {
  const pending: Stop[] = [];
  const waiters: { resolve: (stop: Stop) => void }[] = [];
  const listener = vscode.debug.onDidReceiveDebugSessionCustomEvent((event) => {
    if (event.event !== STOP_EVENT) return;
    const body = recordOf(event.body);
    const stop: Stop = {
      reason: String(body.reason ?? ""),
      threadId: Number(body.threadId ?? 0),
      line: Number(body.line ?? 0),
    };
    const waiter = waiters.shift();
    if (waiter === undefined) pending.push(stop);
    else waiter.resolve(stop);
  });
  return {
    next: () => {
      const ready = pending.shift();
      if (ready !== undefined) return Promise.resolve(ready);
      const resume = Promise.withResolvers<Stop>();
      waiters.push({ resolve: resume.resolve });
      return resume.promise;
    },
    dispose: () => listener.dispose(),
  };
}

async function stackFrames(session: vscode.DebugSession, threadId: number): Promise<Body[]> {
  const body = recordOf(await session.customRequest("stackTrace", { threadId }));
  return Array.isArray(body.stackFrames) ? body.stackFrames as Body[] : [];
}

async function variablesOf(session: vscode.DebugSession, frameId: unknown, scope: number): Promise<Record<string, string>> {
  const scopes = recordOf(await session.customRequest("scopes", { frameId: Number(frameId) }));
  const list = Array.isArray(scopes.scopes) ? scopes.scopes as Body[] : [];
  const body = recordOf(await session.customRequest("variables", { variablesReference: list[scope]?.variablesReference }));
  const entries = Array.isArray(body.variables) ? body.variables as Body[] : [];
  const values: Record<string, string> = {};
  for (const entry of entries) values[String(entry.name)] = String(entry.value);
  return values;
}

/** Resolve when `uri`'s diagnostics satisfy `ready`, failing within the bound otherwise. */
async function diagnosticsOf(uri: vscode.Uri, ready: (diagnostics: readonly vscode.Diagnostic[]) => boolean, what: string): Promise<readonly vscode.Diagnostic[]> {
  const done = Promise.withResolvers<readonly vscode.Diagnostic[]>();
  const check = (): void => {
    const current = vscode.languages.getDiagnostics(uri);
    if (ready(current)) done.resolve(current);
  };
  const listener = vscode.languages.onDidChangeDiagnostics((event) => {
    if (event.uris.some((item) => item.toString() === uri.toString())) check();
  });
  check();
  try {
    return await withTimeout(done.promise, what);
  } finally {
    listener.dispose();
  }
}

function codeOf(diagnostic: vscode.Diagnostic): string {
  const code = diagnostic.code;
  return typeof code === "object" && code !== null ? String(code.value) : String(code);
}

/** A Toolkit 2.2 main file in the line-oriented text form (docs/spec/formats/legacy/text-formats.md). */
function tk2MainFile(): Uint8Array {
  const lines = ["RPGTLKIT MAIN", "2", "2", "0", "start.prg", "", "1", "0", "0", "0", "start.brd", "hero.tem", "0", "0", "0"];
  for (let k = 0; k < 501; k += 1) lines.push("", "0");
  lines.push("0", "0", "0", "", "", "Web", "2", "", "", "", "", "", "");
  for (let k = 0; k < 51; k += 1) lines.push("0", "");
  lines.push("");
  return new TextEncoder().encode(lines.join("\r\n") + "\r\n");
}

/**
 * The running project through the real web client and worker server
 * (docs/spec/engine/rpgcode-tooling.md#tool-1-project): an unselected project leaves a
 * program unassessed, and selecting a Toolkit 2 `.gam` makes its dialogue parse.
 */
async function runningProjectScenario(folder: vscode.WorkspaceFolder): Promise<void> {
  const write = (path: string, bytes: Uint8Array): Thenable<void> => vscode.workspace.fs.writeFile(vscode.Uri.joinPath(folder.uri, ...path.split("/")), bytes);
  const modern = writeMainFile({
    ...newProjectMainFile(), startupPrg: "uses.prg", initBoard: "", menuPlugin: "", fightPlugin: "", packagePlugins: [],
  });
  if (!modern.ok) fail(modern.error.message);
  await write("legacy/Main/legacy.gam", tk2MainFile());
  await write("legacy/Prg/talk.prg", new TextEncoder().encode("Hello there\n"));
  await write("modern/Main/modern.gam", modern.value);
  await write("modern/Prg/talk.prg", new TextEncoder().encode("Hello there\n"));
  await write("modern/Prg/lint.prg", new TextEncoder().encode('nope()\nmwin("hi")\n'));
  await write("modern/tkr-lint.json", new TextEncoder().encode(JSON.stringify({ severity: { "lint/unknown-command": "warning" } })));
  await write("modern/Prg/fmt.prg", new TextEncoder().encode("if (x) {\nMWIN(hello)\n}\n"));
  await write("modern/Prg/uses.prg", new TextEncoder().encode('#include "tools/my lib.prg"\ny = helper(1)\n'));
  await write("modern/Prg/Tools/My Lib.PRG", new TextEncoder().encode("// helpers\nfunction helper(a) { return a }\nfunction spare() { return 1 }\n"));
  const settings = vscode.workspace.getConfiguration("rpgcode");
  await settings.update("project", undefined, vscode.ConfigurationTarget.Workspace);

  const talk = vscode.Uri.joinPath(folder.uri, "legacy", "Prg", "talk.prg");
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(talk));
  const unassessed = await diagnosticsOf(talk, (items) => items.some((item) => codeOf(item) === "project.unassessed"), "the unassessed marker");
  equal(unassessed.some((item) => codeOf(item) === "syntax.error"), true, "without a project the .prg is read provisionally as 3.1");

  await settings.update("project", "legacy/Main/legacy.gam", vscode.ConfigurationTarget.Workspace);
  const onlyLintAssessment = (items: readonly vscode.Diagnostic[]): boolean =>
    items.length === 1 && codeOf(items[0]!) === "lint.unassessed";
  await diagnosticsOf(talk, onlyLintAssessment, "the Toolkit 2 dialogue to parse and show the lint assessment");

  await settings.update("project", "modern/Main/modern.gam", vscode.ConfigurationTarget.Workspace);
  const modernTalk = vscode.Uri.joinPath(folder.uri, "modern", "Prg", "talk.prg");
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(modernTalk));
  await diagnosticsOf(modernTalk, (items) => items.length === 1 && codeOf(items[0]!) === "syntax.error", "the 3.1 project's genuine error");
  await diagnosticsOf(talk, (items) => items.some((item) => codeOf(item) === "project.unassessed"), "the old project's file to be unassessed");

  // #2081: go to definition across an include lands on the file's own URI, spelled as it is.
  const uses = vscode.Uri.joinPath(folder.uri, "modern", "Prg", "uses.prg");
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uses));
  await diagnosticsOf(uses, onlyLintAssessment, "the include program to have no lint findings");
  const targets = await withTimeout(
    vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>("vscode.executeDefinitionProvider", uses, new vscode.Position(1, 5)),
    "web language-server definition",
  );
  const target = targets[0];
  const targetUri = target === undefined ? undefined : "targetUri" in target ? target.targetUri : target.uri;
  equal(targetUri?.toString(), vscode.Uri.joinPath(folder.uri, "modern", "Prg", "Tools", "My Lib.PRG").toString(), "definition opens the included file");
  const targetText = new TextDecoder().decode(await vscode.workspace.fs.readFile(targetUri!));
  equal(targetText.includes("function helper"), true, "the definition URI is readable through the workspace");

  // #2105: the syntax error in another program initially prevents closure.
  // Fix that open buffer and verify that the selected .gam makes the unused rule run.
  const library = await vscode.workspace.openTextDocument(targetUri!);
  await vscode.window.showTextDocument(library);
  await diagnosticsOf(library.uri, onlyLintAssessment, "the unused-function rule to remain unassessed while the project is invalid");
  const talkDocument = await vscode.workspace.openTextDocument(modernTalk);
  const fixTalk = new vscode.WorkspaceEdit();
  fixTalk.replace(modernTalk, new vscode.Range(0, 0, talkDocument.lineCount, 0), 'mwin("Hello there")\n');
  equal(await vscode.workspace.applyEdit(fixTalk), true, "fix the other open project buffer");
  const unused = await diagnosticsOf(library.uri, (items) => items.some((item) => codeOf(item) === "lint/unused-function"), "the project-wide unused function");
  equal(JSON.stringify(unused.map((item) => [codeOf(item), item.range.start.line])), JSON.stringify([["lint/unused-function", 2]]), "only spare is unused in the selected project");

  // #2074: the project's lint findings, at the severity its tkr-lint.json sets.
  const linted = vscode.Uri.joinPath(folder.uri, "modern", "Prg", "lint.prg");
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(linted));
  const findings = await diagnosticsOf(linted, (items) => items.length > 0, "the project lint findings");
  equal(JSON.stringify(findings.map((item) => [codeOf(item), item.severity, item.range.start.line])), JSON.stringify([["lint/unknown-command", vscode.DiagnosticSeverity.Warning, 0]]), "nope() is reported at the configured severity and mwin is not");

  // #2091: a 3.1 project's file is formatted by TOOL-4; a Toolkit 2 project's file is refused unchanged.
  const formatOptions = { tabSize: 4, insertSpaces: true };
  const fmt = vscode.Uri.joinPath(folder.uri, "modern", "Prg", "fmt.prg");
  const fmtDocument = await vscode.workspace.openTextDocument(fmt);
  await vscode.window.showTextDocument(fmtDocument);
  await diagnosticsOf(fmt, (items) => items.some((item) => codeOf(item) === "style/format"), "the style finding on the format program");
  const formatEdits = await withTimeout(
    vscode.commands.executeCommand<vscode.TextEdit[]>("vscode.executeFormatDocumentProvider", fmt, formatOptions),
    "web language-server formatting",
  );
  const formatEdit = new vscode.WorkspaceEdit();
  formatEdit.set(fmt, formatEdits ?? []);
  equal(await vscode.workspace.applyEdit(formatEdit), true, "the formatting edit applies");
  equal(fmtDocument.getText(), "if (x) {\n    mwin(hello)\n}\n", "the 3.1 file is formatted");
  await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");

  await settings.update("project", "legacy/Main/legacy.gam", vscode.ConfigurationTarget.Workspace);
  await diagnosticsOf(talk, onlyLintAssessment, "the Toolkit 2 project to be selected again");
  const refused = await withTimeout(
    vscode.commands.executeCommand<vscode.TextEdit[] | undefined>("vscode.executeFormatDocumentProvider", talk, formatOptions),
    "web language-server formatting refusal",
  );
  equal((refused ?? []).length, 0, "a Toolkit 2 project's file is not rewritten");

  await settings.update("project", undefined, vscode.ConfigurationTarget.Workspace);
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  log("the running-project scenario passed in VS Code for the Web");
}

/** Windows-1252 text as bytes: the program format (docs/spec/formats/rpgcode-program.md), not UTF-8. */
function latin1(text: string): Uint8Array {
  return Uint8Array.from(text, (ch) => ch.charCodeAt(0));
}

/** Decode the relative semantic-token data of `vscode.provideDocumentSemanticTokens` into `line:type:text` rows. */
function semanticRows(document: vscode.TextDocument, legend: vscode.SemanticTokensLegend, data: Uint32Array): string[] {
  const rows: string[] = [];
  let line = 0;
  let start = 0;
  for (let index = 0; index < data.length; index += 5) {
    line += data[index]!;
    start = data[index]! === 0 ? start + data[index + 1]! : data[index + 1]!;
    const text = document.lineAt(line).text.slice(start, start + data[index + 2]!);
    const modifiers = legend.tokenModifiers.filter((_, bit) => (data[index + 4]! & (1 << bit)) !== 0);
    rows.push(`${line}:${legend.tokenTypes[data[index + 3]!]}${modifiers.length === 0 ? "" : `+${modifiers.join("+")}`}:${text}`);
  }
  return rows;
}

/**
 * Native text editing of a program through the real web client and worker server, with the editor extension's commands
 * (story 11.7, docs/spec/engine/rpgcode-tooling.md#tool-10): live colouring, comment and symbol navigation, call tips,
 * command and header insertion, a Windows-1252 file that survives an edit and a save, and the distraction-free command.
 */
export async function programEditingScenario(folder: vscode.WorkspaceFolder): Promise<void> {
  const uri = vscode.Uri.joinPath(folder.uri, "Prg", "intro.prg");
  const source = '// Intro scene\r\nfunction greet(name) {\r\n    mwin("Hello, caf\u00e9")\r\n}\r\n:retry\r\n** Wrap up\r\nx = 1 // trailing\r\n';
  log("step: write"); await withTimeout(Promise.resolve(vscode.workspace.fs.writeFile(uri, latin1(source))), "write");

  // The language registers semantic highlighting and Windows-1252 as its defaults, so the file opens as the bytes are.
  const language = { languageId: "rpgcode" };
  equal(vscode.workspace.getConfiguration("editor", language).get("semanticHighlighting.enabled"), true, "semantic highlighting is on for RPGCode");
  equal(vscode.workspace.getConfiguration("files", language).get("encoding"), "windows1252", "RPGCode files open as Windows-1252");
  log("step: open"); const document = await withTimeout(Promise.resolve(vscode.workspace.openTextDocument(uri)), "openTextDocument", 20000);
  log("step: show"); const editor = await withTimeout(Promise.resolve(vscode.window.showTextDocument(document)), "showTextDocument", 20000);
  equal(document.languageId, "rpgcode", "a .prg opens in the RPGCode language");
  equal(document.getText(), source, "the Windows-1252 byte reads as one character and the endings are kept");
  await diagnosticsOf(uri, (items) => items.some((item) => codeOf(item) === "project.unassessed"), "the server to have analysed the program");

  log("step: tokens");
  // Live colouring: the server's semantic tokens, with the legend the extension declared.
  const legend = await withTimeout(vscode.commands.executeCommand<vscode.SemanticTokensLegend>("vscode.provideDocumentSemanticTokensLegend", uri), "the semantic token legend");
  const tokens = await withTimeout(vscode.commands.executeCommand<vscode.SemanticTokens>("vscode.provideDocumentSemanticTokens", uri), "semantic tokens");
  equal(JSON.stringify(semanticRows(document, legend, tokens.data)), JSON.stringify([
    "0:comment:// Intro scene",
    "1:keyword:function",
    "1:function+declaration:greet",
    "2:function+defaultLibrary:mwin",
    '2:string:"Hello, caf\u00e9"',
    "4:label::retry",
    "5:comment:** Wrap up",
    "6:number:1",
    "6:comment:// trailing",
  ]), "the program is coloured by class");

  log("step: symbols");
  // Navigation: the Outline lists the functions, labels and the comments that start a line, in source order.
  const symbols = await withTimeout(vscode.commands.executeCommand<vscode.DocumentSymbol[]>("vscode.executeDocumentSymbolProvider", uri), "document symbols");
  equal(JSON.stringify(symbols.map((symbol) => [symbol.range.start.line, symbol.name])), JSON.stringify([[0, "Intro scene"], [1, "greet"], [4, "retry"], [5, "Wrap up"]]), "comments, functions and labels are bookmarks");

  log("step: tip");
  // Call tips: the signature of the call the cursor is in.
  const tip = await withTimeout(vscode.commands.executeCommand<vscode.SignatureHelp>("vscode.executeSignatureHelpProvider", uri, new vscode.Position(2, 10)), "signature help");
  equal(tip?.signatures[0]?.label.startsWith("mwin("), true, "the call tip names the command");

  log("step: header");
  // Header template: the setting's text, expanded for the file, at the start of the open program.
  await vscode.workspace.getConfiguration("rpgToolkit", uri).update("program.headerTemplate", "// {name} ({file})\n", vscode.ConfigurationTarget.Workspace);
  await vscode.commands.executeCommand("tkr.insertProgramHeader");
  equal(document.lineAt(0).text, "// intro (intro.prg)", "the header is expanded for this file");
  equal(document.lineAt(1).text, "// Intro scene", "the program follows the header");

  log("step: command");
  // Command insertion: the command and its required parameters, with the parameters selected for overtyping.
  editor.selection = new vscode.Selection(new vscode.Position(8, 0), new vscode.Position(8, 0));
  await vscode.commands.executeCommand("tkr.insertProgramCommand", { name: "mwin" });
  equal(document.lineAt(8).text, "mwin(text)", "the command is inserted at the cursor");
  equal(document.getText(editor.selection), "text", "the parameter text is selected");

  log("step: save");
  // Save: the edited file is still Windows-1252 with its CRLF endings; nothing became UTF-8.
  equal(await document.save(), true, "the program saves");
  const saved = await vscode.workspace.fs.readFile(uri);
  const expected = '// intro (intro.prg)\r\n// Intro scene\r\nfunction greet(name) {\r\n    mwin("Hello, caf\u00e9")\r\n}\r\n:retry\r\n** Wrap up\r\nx = 1 // trailing\r\nmwin(text)';
  equal(String.fromCharCode(...saved), expected, "the saved bytes are Windows-1252 with CRLF");
  equal(saved.includes(0xe9), true, "the accented letter is one byte");

  log("step: new program");
  // New program: a new file starts with the header and opens in the editor.
  log("new: command 1");
  await withTimeout(Promise.resolve(vscode.commands.executeCommand("tkr.newProgram", { path: "Prg/made.prg" })), "tkr.newProgram", 20000);
  log("new: command 1 done");
  const made = vscode.Uri.joinPath(folder.uri, "Prg", "made.prg");
  equal(String.fromCharCode(...await vscode.workspace.fs.readFile(made)), "// made (made.prg)\r\n", "the new program begins with the expanded header");
  equal(vscode.window.activeTextEditor?.document.uri.toString(), made.toString(), "the new program opens");
  log("new: command 2");
  await withTimeout(Promise.resolve(vscode.commands.executeCommand("tkr.newProgram", { path: "Prg/made.prg" })), "second tkr.newProgram", 20000);
  equal(String.fromCharCode(...await vscode.workspace.fs.readFile(made)), "// made (made.prg)\r\n", "a new program never replaces a file");

  log("step: zen");
  // Distraction-free: the command is registered and runs VS Code's own Zen mode (twice, so it is left as it was found).
  equal((await vscode.commands.getCommands(true)).includes("tkr.distractionFree"), true, "the distraction-free command is contributed");
  await vscode.commands.executeCommand("tkr.distractionFree");
  await vscode.commands.executeCommand("tkr.distractionFree");

  await vscode.workspace.getConfiguration("rpgToolkit", uri).update("program.headerTemplate", undefined, vscode.ConfigurationTarget.Workspace);
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  log("the program-editing scenario passed in VS Code for the Web");
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function prepareAudioGameFiles(extensionUri: vscode.Uri, fontPath: string): Promise<[string, Uint8Array][]> {
  const proofDir = vscode.Uri.joinPath(extensionUri, "dist", "sf3-webview-probe");
  const demoBytes = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(proofDir, "demo.tpk"));
  const loaded = loadPackage({ kind: "tpk", name: "demo.tpk", bytes: demoBytes });
  if (!loaded.ok) fail(`the demo game package loads for the player session: ${loaded.error.message}`);
  const files = new Map(loaded.value.files.map((file) => [file.path, file.bytes]));
  const mainBytes = files.get("Main/demo.gam");
  const boardBytes = files.get("Boards/start.brd");
  if (mainBytes === undefined || boardBytes === undefined) fail("the demo package contains its main game and start board");
  const main = readMainFile(new BinaryReader(mainBytes));
  if (!main.ok) fail(`the demo game's main file parses: ${main.error.message}`);
  const board = readBoard(new BinaryReader(boardBytes));
  if (!board.ok) fail(`the demo game's start board parses: ${board.error.message}`);
  const writtenMain = writeMainFile({
    ...main.value,
    audioSettings: {
      tracks: MAIN_AUDIO_BUILTIN_TRACKS.map((name) => ({ name, voiceCount: 8 })),
      voiceCap: 16,
      defaultSoundFont: fontPath,
    },
  });
  if (!writtenMain.ok) fail(`the demo game's audio settings serialize: ${writtenMain.error.message}`);
  const writtenBoard = writeBoard({
    ...board.value,
    properties: { ...board.value.properties, backgroundMusic: "test.mid" },
  });
  if (!writtenBoard.ok) fail(`the demo's test music cue serializes: ${writtenBoard.error.message}`);
  files.set("Main/demo.gam", writtenMain.value);
  files.set("Boards/start.brd", writtenBoard.value);
  files.set("Media/test-minimal.sf3", await vscode.workspace.fs.readFile(vscode.Uri.joinPath(proofDir, "test-minimal.sf3")));
  files.set("Media/TK-16.sf2", await vscode.workspace.fs.readFile(vscode.Uri.joinPath(proofDir, "TK-16.sf2")));
  files.set("Media/test.mid", await vscode.workspace.fs.readFile(vscode.Uri.joinPath(proofDir, "midi0-480-default-tempo.mid")));
  return [...files];
}

async function playerAudioMonitor(
  font: string,
  playerUrl: string,
  workletUrl: string,
  decodeWorkerUrl: string,
  expectedBankSha256: string,
): Promise<void> {
  const host = window as unknown as {
    __session?: {
      tick(): number;
      boardKey(): string | null;
      audioState(): { open: readonly { readonly id: number; readonly track: string; readonly asset: unknown }[]; scheduled: readonly unknown[] };
      audioError(): string | null;
    };
    __tkrWasmProvenance?: {
      uses: readonly { readonly operation: string; readonly source: string; readonly byteLength: number | null; readonly sha256: string | null; readonly resourceUrl: string | null; readonly executionUrl: string | null; readonly realm: string; readonly negativeControl: boolean; readonly unknownBytes: boolean }[];
      flush(): Promise<void>;
      probeWorker(resourceUrl: string): Promise<void>;
    };
    __tkrAudioAnalyser?: AnalyserNode;
    __tkrAudioContext?: AudioContext;
    __tkrAudioBankLoads?: readonly { readonly bankId: string; readonly bankSource: string; readonly bankSha: string | null; readonly byteLength: number; readonly sha256: string }[];
    __tkrAudioBankPending?: Promise<void>[];
    __tkrAudioDiagnostics?: {
      readonly violations: readonly unknown[];
      readonly workletLoads: readonly { readonly url: string; readonly error: string | null }[];
      readonly warnings: readonly string[];
      readonly scriptProcessorCalls: number;
      readonly workletNodeTypes: readonly string[];
      readonly productionResource: unknown;
    };
    __tkrAudioPost(message: unknown): void;
  };
  const delay = (milliseconds: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, milliseconds));
  const hashBytes = async (bytes: Uint8Array): Promise<string> => {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  };
  const deadline = Date.now() + 45_000;
  let session = host.__session;
  let confirmCount = 0;
  while ((session === undefined || session.boardKey() === null) && Date.now() < deadline) {
    if (session !== undefined && confirmCount < 2 && session.tick() >= (confirmCount + 1) * 30) {
      // The demo title screen needs the same two Enter presses as the real-player browser test.
      const eventInit = { key: "Enter", code: "Enter", bubbles: true, cancelable: true };
      window.dispatchEvent(new KeyboardEvent("keydown", eventInit));
      window.dispatchEvent(new KeyboardEvent("keyup", eventInit));
      confirmCount += 1;
    }
    await delay(50);
    session = host.__session;
  }
  let peak = 0;
  let midiOpen = false;
  while (Date.now() < deadline) {
    session = host.__session;
    if (session !== undefined) {
      const audio = session.audioState();
      midiOpen = audio.open.some((entry) => String(entry.asset).toLowerCase().endsWith("test.mid"));
      if (midiOpen) {
        const analyser = host.__tkrAudioAnalyser;
        if (analyser !== undefined) {
          const samples = new Float32Array(analyser.fftSize);
          analyser.getFloatTimeDomainData(samples);
          for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
        }
      }
      if (midiOpen && peak > 0.0001) break;
    }
    await delay(50);
  }
  const provenance = host.__tkrWasmProvenance;
  let workerProbeError: string | null = null;
  try {
    if (provenance === undefined) throw new Error("the WebView Wasm provenance preloader did not run");
    await provenance.probeWorker(decodeWorkerUrl);
  } catch (error) {
    workerProbeError = String(error);
  }
  await provenance?.flush();
  const diagnostics = host.__tkrAudioDiagnostics;
  const workletLoad = diagnostics?.workletLoads.find((load) => load.url === workletUrl);
  const workletWasmUses: { operation: string; source: string; byteLength: number | null; sha256: string | null; unknownBytes: boolean }[] = [];
  const workletWasmControlUses: { operation: string; source: string; byteLength: number | null; sha256: string | null; unknownBytes: boolean }[] = [];
  let workletProbeError: string | null = null;
  if (workletLoad === undefined) workletProbeError = `the exact production worklet was not loaded: ${workletUrl}`;
  else if (workletLoad.error !== null) workletProbeError = `the exact production worklet failed to load: ${workletLoad.error}`;
  else if (host.__tkrAudioContext === undefined) workletProbeError = "the production player did not create an AudioContext";
  else {
    try {
      const monitor = new AudioWorkletNode(host.__tkrAudioContext, "tkr-wasm-source-probe");
      monitor.connect(host.__tkrAudioContext.destination);
      const waitFor = (matches: (data: unknown) => boolean, what: string): Promise<unknown> => new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`the production worklet did not report ${what}`)), 5000);
        const handler = ({ data }: MessageEvent<unknown>) => {
          if (!matches(data)) return;
          clearTimeout(timer);
          monitor.port.removeEventListener("message", handler);
          resolve(data);
        };
        monitor.port.addEventListener("message", handler);
        monitor.port.start();
      });
      const foreignResult = waitFor(
        (data) => data === "foreign-complete" || (typeof data === "object" && data !== null && "kind" in data),
        "the foreign-Wasm sensitivity control",
      );
      monitor.port.postMessage("foreign");
      const foreign = await foreignResult;
      const observed = waitFor(Array.isArray, "Wasm provenance");
      monitor.port.postMessage("sources");
      const rawUses = await observed as unknown[];
      monitor.disconnect();
      for (const raw of rawUses) {
        const use = raw as { operation?: unknown; source?: unknown; bytes?: unknown; negativeControl?: unknown; unknownBytes?: unknown };
        const bytes = use.bytes instanceof Uint8Array ? use.bytes : null;
        const target = use.negativeControl === true ? workletWasmControlUses : workletWasmUses;
        target.push({
          operation: String(use.operation ?? ""),
          source: String(use.source ?? ""),
          byteLength: bytes?.byteLength ?? null,
          sha256: bytes === null ? null : await hashBytes(bytes),
          unknownBytes: bytes === null || use.unknownBytes === true,
        });
      }
    } catch (error) {
      workletProbeError = String(error);
    }
  }
  // Negative control (docs/spec/engine/runners.md#vscode-worklet-url): the policy admits only the worklet's exact path,
  // so another script beside it on the resource origin must be refused with a violation event.
  const siblingUrl = new URL("csp-sibling-probe.js", workletUrl).href;
  await new Promise<void>((done) => {
    const script = document.createElement("script");
    script.src = siblingUrl;
    script.onload = script.onerror = () => done();
    document.head.append(script);
  });
  await delay(100);
  await Promise.all(host.__tkrAudioBankPending ?? []);
  const bankLoads = host.__tkrAudioBankLoads ?? [];
  const expectedBankId = font === "sf3" ? "media/test-minimal.sf3" : "media/tk-16.sf2";
  const workletSucceeded = workletLoad?.error === null;
  const bankProvenance = !workletSucceeded
    ? "unverified: production ScriptProcessor fallback exposes no AudioWorklet bank message"
    : bankLoads.some((load) => load.bankId.toLowerCase() === expectedBankId
      && load.sha256 === expectedBankSha256 && load.bankSha === expectedBankSha256)
      ? "captured"
      : "missing: production AudioWorklet bank bytes did not match the selected game bank";
  const audioState = session?.audioState();
  const report = document.querySelector<HTMLPreElement>("#report");
  const wasmUses = provenance?.uses ?? [];
  const evidence = {
    playerUrl,
    font,
    expectedBankId,
    expectedBankSha256,
    bankLoads,
    bankProvenance,
    productionResource: diagnostics?.productionResource,
    decodeWorkerUrl,
    playerScriptUrls: [...document.scripts].map((script) => script.src).filter(Boolean),
    workletUrl,
    siblingUrl,
    workletLoads: diagnostics?.workletLoads ?? [],
    workletProbeError,
    workerProbeError,
    workletWasmUses,
    workletWasmControlUses,
    tick: session?.tick() ?? null,
    boardKey: session?.boardKey() ?? null,
    audioOpen: audioState?.open.map((entry) => ({ id: entry.id, track: entry.track, asset: String(entry.asset) })) ?? [],
    scheduledCount: audioState?.scheduled.length ?? 0,
    midiOpen,
    peak,
    audioError: session?.audioError() ?? null,
    reportVisible: report !== null && !report.hidden,
    reportText: report?.textContent ?? null,
    wasmUses,
    violations: diagnostics?.violations ?? [],
    warnings: diagnostics?.warnings ?? [],
    scriptProcessorCalls: diagnostics?.scriptProcessorCalls ?? 0,
    workletNodeTypes: diagnostics?.workletNodeTypes ?? [],
  };
  host.__tkrAudioPost({ type: "sf3-audio-proof", ...evidence });
}

/** Drive the real editor player launch handshake and game session in a VS Code WebView. */
async function vscodePlayerWebviewAudioScenario(): Promise<void> {
  const extension = vscode.extensions.getExtension("tk-reawakened.editor");
  if (extension === undefined) fail("the RPG Toolkit editor extension is installed in VS Code for the Web");
  if (extension.id !== "tk-reawakened.editor") fail(`the production player belongs to the editor extension, not ${extension.id}`);
  await extension.activate();
  const dist = vscode.Uri.joinPath(extension.extensionUri, "dist");
  const proofDir = vscode.Uri.joinPath(dist, "sf3-webview-probe");
  const decoderBytes = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(proofDir, "decoder.wasm"));
  const expectedDecoderSha256 = new TextDecoder().decode(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(proofDir, "decoder.sha256"))).trim();
  if (!/^[0-9a-f]{64}$/.test(expectedDecoderSha256) || await sha256Hex(decoderBytes) !== expectedDecoderSha256) {
    fail("the staged decoder bytes match the reviewed WebAssembly digest pin");
  }
  const expectedForeignWasmSha256 = await sha256Hex(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
  const manifestBytes = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(dist, "player-assets.json"));
  const bundledPaths: unknown = JSON.parse(new TextDecoder().decode(manifestBytes));
  if (!Array.isArray(bundledPaths) || bundledPaths.some((path) =>
    typeof path !== "string" || path.startsWith("/") || path.split("/").includes(".."))) {
    fail("the production player asset manifest contains only relative bundle paths");
  }
  const bundled = await Promise.all(bundledPaths.map(async (path: string): Promise<[string, Uint8Array]> =>
    [path, await vscode.workspace.fs.readFile(vscode.Uri.joinPath(dist, "player-assets", ...path.split("/")))]));
  const playerUri = vscode.Uri.joinPath(dist, "player.js");
  const workletUri = vscode.Uri.joinPath(dist, "audio-worklet.js");
  const workerUri = vscode.Uri.joinPath(dist, "decode-worker.js");

  const runPlayer = async (font: "sf3" | "sf2"): Promise<Body> => {
    const expectedBankFile = font === "sf3" ? "test-minimal.sf3" : "TK-16.sf2";
    const expectedBankBytes = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(proofDir, expectedBankFile));
    const expectedBankSha256 = await sha256Hex(expectedBankBytes);
    const panel = vscode.window.createWebviewPanel("tkr.sf3Proof", `${font.toUpperCase()} player session`, vscode.ViewColumn.Beside, {
      enableScripts: true,
      localResourceRoots: [dist],
    });
    const nonce = Array.from(crypto.getRandomValues(new Uint8Array(18)), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const playerUrl = panel.webview.asWebviewUri(playerUri).toString();
    const workletUrl = panel.webview.asWebviewUri(workletUri).toString();
    const decodeWorkerUrl = panel.webview.asWebviewUri(workerUri).toString();
    const bootstrapCode = `(${installWasmProvenance.toString()})("page");(() => {
      const api = acquireVsCodeApi();
      window.acquireVsCodeApi = () => api;
      window.__tkrAudioPost = (message) => api.postMessage(message);
      const warnings = []; const violations = []; const workletLoads = []; const workletNodeTypes = [];
      const bankLoads = []; const bankPending = [];
      window.__tkrAudioBankLoads = bankLoads;
      window.__tkrAudioBankPending = bankPending;
      const warn = console.warn.bind(console);
      console.warn = (...args) => { warnings.push(args.map(String).join(" ")); warn(...args); };
      window.addEventListener("securitypolicyviolation", (event) => violations.push({
        blockedURI: event.blockedURI, effectiveDirective: event.effectiveDirective,
        violatedDirective: event.violatedDirective, originalPolicy: event.originalPolicy,
      }));
      const addModule = AudioWorklet.prototype.addModule;
      AudioWorklet.prototype.addModule = function(url, options) {
        const load = { url: String(url), error: null }; workletLoads.push(load);
        return addModule.call(this, url, options).catch((error) => { load.error = String(error); throw error; });
      };
      const originalContext = window.AudioContext;
      window.AudioContext = class extends originalContext {
        constructor(...args) { super(...args); window.__tkrAudioContext = this; }
      };
      const originalScriptProcessor = originalContext.prototype.createScriptProcessor;
      let scriptProcessorCalls = 0;
      originalContext.prototype.createScriptProcessor = function(...args) {
        scriptProcessorCalls += 1;
        return originalScriptProcessor.apply(this, args);
      };
      const originalWorkletNode = window.AudioWorkletNode;
      window.AudioWorkletNode = class extends originalWorkletNode {
        constructor(context, name, options) {
          workletNodeTypes.push(name);
          super(context, name, options);
          if (name !== "tkr-pcm-processor") return;
          const originalPost = this.port.postMessage.bind(this.port);
          this.port.postMessage = (message, transfer) => {
            if (message !== null && typeof message === "object") {
              const envelope = message;
              const nested = envelope.message;
              if (envelope.kind === "message" && nested?.kind === "setBank") {
                const raw = nested.bankBytes;
                const bytes = raw instanceof Uint8Array ? raw : raw instanceof ArrayBuffer ? new Uint8Array(raw) : null;
                const bank = nested.bank;
                const entry = {
                  bankId: String(bank?.id ?? ""),
                  bankSource: String(bank?.source ?? ""),
                  bankSha: typeof nested.bankSha === "string" ? nested.bankSha : null,
                  byteLength: bytes?.byteLength ?? 0,
                };
                if (bytes === null) bankLoads.push({ ...entry, sha256: null });
                else bankPending.push(crypto.subtle.digest("SHA-256", bytes).then((digest) => {
                  bankLoads.push({
                    ...entry,
                    sha256: Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(""),
                  });
                }));
              }
            }
            return originalPost(message, transfer);
          };
        }
      };
      const originalConnect = AudioNode.prototype.connect;
      AudioNode.prototype.connect = function(destination, ...args) {
        const result = originalConnect.call(this, destination, ...args);
        if (destination === this.context.destination) {
          if (window.__tkrAudioAnalyser === undefined) {
            const analyser = this.context.createAnalyser();
            analyser.fftSize = 2048;
            window.__tkrAudioAnalyser = analyser;
            originalConnect.call(analyser, this.context.destination);
          }
          originalConnect.call(this, window.__tkrAudioAnalyser);
        }
        return result;
      };
      window.__tkrAudioDiagnostics = {
        warnings, violations, workletLoads, workletNodeTypes,
        get scriptProcessorCalls() { return scriptProcessorCalls; },
        productionResource: {
          extensionId: "tk-reawakened.editor",
          extensionUri: ${JSON.stringify(extension.extensionUri.toString())},
          playerUrl: ${JSON.stringify(playerUrl)},
          workletUrl: ${JSON.stringify(workletUrl)},
          decodeWorkerUrl: ${JSON.stringify(decodeWorkerUrl)},
        },
      };
    })();`;
    const bootstrap = `<script nonce="${nonce}">${bootstrapCode}</script>`;
    const playerScript = `<script nonce="${nonce}" src="${playerUrl}"></script>`;
    const monitor = `<script nonce="${nonce}">(${playerAudioMonitor.toString()})(${JSON.stringify(font)}, ${JSON.stringify(playerUrl)}, ${JSON.stringify(workletUrl)}, ${JSON.stringify(decodeWorkerUrl)}, ${JSON.stringify(expectedBankSha256)}).catch((error) => window.__tkrAudioPost({ type: "sf3-audio-proof", font: ${JSON.stringify(font)}, error: String(error) }));</script>`;
    const html = createVscodePlayerHtml(panel.webview.cspSource, playerUrl, nonce, workletUrl).replace(playerScript, `${bootstrap}${playerScript}${monitor}`);
    if (!html.includes(playerScript)) fail("the generated WebView contains the exact production player URI");
    const files = await prepareAudioGameFiles(extension.extensionUri, font === "sf3" ? "Media/test-minimal.sf3" : "Media/TK-16.sf2");
    const launch = {
      type: "launch",
      main: "Main/demo.gam",
      project: "sf3-webview-proof",
      projectFolder: "",
      seed: 7,
      files,
      bundled,
      workletUrl,
      decodeWorkerUrl,
    };
    let launchSent = false;
    let listener: vscode.Disposable | undefined;
    const resultMessage = new Promise<Body>((resolve, reject) => {
      listener = panel.webview.onDidReceiveMessage((message: unknown) => {
        const value = recordOf(message);
        if (value.type === "ready" && !launchSent) {
          launchSent = true;
          void panel.webview.postMessage(launch).then((posted) => {
            if (!posted) reject(new Error("the VS Code webview rejected the production player launch payload"));
          }, reject);
          return;
        }
        if (value.type === "status" && recordOf(value.status).state === "failed") {
          reject(new Error(`the actual player session failed: ${JSON.stringify(value.status)}`));
          return;
        }
        if (value.type !== "sf3-audio-proof" || value.font !== font) return;
        listener?.dispose();
        if (typeof value.error === "string") reject(new Error(`${value.error}; evidence=${JSON.stringify(value)}`));
        else resolve(value);
      });
    });
    try {
      panel.webview.html = html;
      return await withTimeout(resultMessage, `the real VS Code ${font.toUpperCase()} player session`, 60_000);
    } finally {
      listener?.dispose();
      panel.dispose();
    }
  };

  for (const font of ["sf3", "sf2"] as const) {
    const proof = await runPlayer(font);
    const evidence = JSON.stringify(proof);
    equal(proof.font, font, `${font.toUpperCase()} proof identifies its game session`);
    const expectedBankId = font === "sf3" ? "media/test-minimal.sf3" : "media/tk-16.sf2";
    equal(proof.expectedBankId, expectedBankId, `${font.toUpperCase()} proof selects the exact game bank`);
    const expectedBankSha256 = String(proof.expectedBankSha256 ?? "");
    if (!/^[0-9a-f]{64}$/.test(expectedBankSha256)) {
      fail(`${font.toUpperCase()} proof records the exact game bank digest: ${evidence}`);
    }
    // The bank the AudioWorklet received is proven directly by its bytes (bankProvenance, asserted below). Substitution
    // warnings are not a bank-identity signal: TK-16 with this game emits none on the worklet path (#3924).
    const warnings = Array.isArray(proof.warnings) ? proof.warnings.map(String) : [];
    if (warnings.some((warning) => warning.startsWith("SoundFont ") && !warning.includes(
      `SoundFont ${expectedBankId} (sha256 ${expectedBankSha256.slice(0, 12)})`,
    ))) {
      fail(`${font.toUpperCase()} production session reported a different soundfont: ${evidence}`);
    }
    const productionResource = recordOf(proof.productionResource);
    const playerUrl = String(proof.playerUrl ?? "");
    if (playerUrl === "") fail(`${font.toUpperCase()} proof records the exact WebView player URI: ${evidence}`);
    equal(productionResource.extensionId, "tk-reawakened.editor", `${font.toUpperCase()} player resource belongs to the editor extension`);
    equal(productionResource.playerUrl, playerUrl, `${font.toUpperCase()} player URI matches its production resource`);
    const playerScriptUrls = Array.isArray(proof.playerScriptUrls) ? proof.playerScriptUrls : [];
    if (!playerScriptUrls.includes(playerUrl)) fail(`${font.toUpperCase()} WebView loaded the exact production player URI: ${evidence}`);
    const decodeWorkerUrl = String(productionResource.decodeWorkerUrl ?? "");
    equal(proof.decodeWorkerUrl, decodeWorkerUrl, `${font.toUpperCase()} decode worker URI matches its production resource`);
    if (decodeWorkerUrl === "") fail(`${font.toUpperCase()} production resource has a decode worker URI: ${evidence}`);
    equal(typeof proof.tick, "number", `${font.toUpperCase()} actual player session advances`);
    const boardIdentity = JSON.stringify(proof.boardKey) ?? "";
    if (!boardIdentity.toLowerCase().includes("start.brd")) fail(`${font.toUpperCase()} actual player did not enter the demo start board: ${boardIdentity}`);
    equal(proof.midiOpen, true, `${font.toUpperCase()} actual player session opens the test MIDI asset`);
    if (typeof proof.peak !== "number" || proof.peak <= 0.0001) fail(`${font.toUpperCase()} actual player session renders non-silent game audio after MIDI opens: ${evidence}`);
    equal(proof.audioError, null, `${font.toUpperCase()} game session reports no audio initialization failure`);
    equal(proof.reportVisible, false, `${font.toUpperCase()} game session leaves the audio failure report hidden`);
    const capturedWasmUses = Array.isArray(proof.wasmUses) ? proof.wasmUses.map(recordOf) : [];
    const workerControlUses = capturedWasmUses.filter((use) => use.negativeControl === true);
    const wasmUses = capturedWasmUses.filter((use) => use.negativeControl !== true);
    if (wasmUses.length === 0) fail(`${font.toUpperCase()} actual player session initializes the bundled decoder: ${evidence}`);
    if (wasmUses.some((use) => use.unknownBytes === true || use.sha256 !== expectedDecoderSha256)) {
      fail(`${font.toUpperCase()} session instantiated unknown or non-bundled stb-vorbis Wasm: ${JSON.stringify(wasmUses)}`);
    }
    if (wasmUses.some((use) => {
      if (use.realm === "page") return typeof use.source !== "string"
        || !use.source.includes("player.js") || use.source.includes("probe.js") || use.source.includes("audio-worklet.js");
      return use.realm !== "worker" || use.resourceUrl !== decodeWorkerUrl
        || typeof use.executionUrl !== "string" || !use.executionUrl.startsWith("blob:");
    })) {
      fail(`${font.toUpperCase()} bundled decoder Wasm call sites are not the actual player or its exact worker: ${JSON.stringify(wasmUses)}`);
    }
    const knownWorkerControlUses = workerControlUses.filter((use) => use.unknownBytes !== true);
    const unknownWorkerControlUses = workerControlUses.filter((use) => use.unknownBytes === true);
    const workerControlOperations = new Set(knownWorkerControlUses.map((use) => use.operation));
    if (knownWorkerControlUses.length === 0 || knownWorkerControlUses.some((use) =>
      use.resourceUrl !== decodeWorkerUrl || typeof use.executionUrl !== "string"
      || !use.executionUrl.startsWith("blob:") || use.sha256 !== expectedForeignWasmSha256)
      || unknownWorkerControlUses.every((use) => use.operation !== "Instance" || use.sha256 !== null)
      || ["Module", "Instance", "compileStreaming", "instantiateStreaming"].some((operation) => !workerControlOperations.has(operation))) {
      fail(`${font.toUpperCase()} exact decode worker failed foreign, streaming, or unknown-byte controls: ${JSON.stringify(workerControlUses)}`);
    }
    equal(proof.workerProbeError, null, `${font.toUpperCase()} exact decode worker exposes the provenance probe`);
    const workletLoads = Array.isArray(proof.workletLoads) ? proof.workletLoads.map(recordOf) : [];
    const workletUrl = String(productionResource.workletUrl ?? "");
    const actualWorklet = workletLoads.find((load) => load.url === workletUrl);
    if (actualWorklet === undefined) fail(`${font.toUpperCase()} actual session did not request the exact production worklet URI ${workletUrl}: ${evidence}`);
    const workletControlUses = Array.isArray(proof.workletWasmControlUses) ? proof.workletWasmControlUses.map(recordOf) : [];
    // docs/spec/engine/runners.md#vscode-worklet-url: the player policy admits the exact worklet, so a load failure is a
    // regression, not an accepted fallback. Chromium reports a CSP-blocked worklet only as this AbortError.
    if (typeof actualWorklet.error === "string") {
      fail(`${font.toUpperCase()} exact production worklet must load under the player policy: ${actualWorklet.error}: ${evidence}`);
    }
    const knownWorkletControls = workletControlUses.filter((use) => use.unknownBytes !== true);
    const unknownWorkletControls = workletControlUses.filter((use) => use.unknownBytes === true);
    const workletControlOperations = new Set(knownWorkletControls.map((use) => use.operation));
    if (knownWorkletControls.length === 0 || knownWorkletControls.some((use) => use.sha256 !== expectedForeignWasmSha256)
      || unknownWorkletControls.every((use) => use.operation !== "Instance" || use.sha256 !== null)
      // An AudioWorklet realm has no fetch or Response, so streaming controls run only in the page and worker realms.
      || ["Module", "Instance"].some((operation) => !workletControlOperations.has(operation))) {
      fail(`${font.toUpperCase()} exact production worklet failed foreign or unknown-byte controls: ${JSON.stringify(workletControlUses)}`);
    }
    equal(proof.workletProbeError, null, `${font.toUpperCase()} exact production worklet exposes the provenance probe`);
    const workletUses = Array.isArray(proof.workletWasmUses) ? proof.workletWasmUses.map(recordOf) : [];
    if (workletUses.some((use) => use.unknownBytes === true || use.sha256 !== expectedDecoderSha256
      || typeof use.source !== "string" || !use.source.includes("audio-worklet.js"))) {
      fail(`${font.toUpperCase()} production worklet instantiated unknown or non-bundled Wasm: ${JSON.stringify(workletUses)}`);
    }
    if (font === "sf3" && workletUses.length === 0) {
      fail(`${font.toUpperCase()} production player did not instantiate its decoder in the actual AudioWorklet: ${evidence}`);
    }
    if (proof.bankProvenance !== "captured") {
      fail(`${font.toUpperCase()} actual AudioWorklet bank bytes were not proven against the selected game bank: ${evidence}`);
    }
    const nodeTypes = Array.isArray(proof.workletNodeTypes) ? proof.workletNodeTypes : [];
    if (!nodeTypes.includes("tkr-pcm-processor")) fail(`${font.toUpperCase()} player did not create the production PCM AudioWorklet node: ${evidence}`);
    // The only expected violation is the sibling control; the worklet itself must raise none.
    const siblingUrl = String(proof.siblingUrl ?? "");
    const violations = (Array.isArray(proof.violations) ? proof.violations : []).map(recordOf);
    const siblingViolations = violations.filter((violation) => violation.blockedURI === siblingUrl);
    if (siblingUrl === "" || siblingViolations.length === 0) {
      fail(`${font.toUpperCase()} another script beside the worklet was not refused by script-src: ${evidence}`);
    }
    const otherViolations = violations.filter((violation) => violation.blockedURI !== siblingUrl);
    if (otherViolations.length > 0) fail(`${font.toUpperCase()} WebView emitted a CSP violation: ${JSON.stringify(otherViolations)}`);
    log(`VS Code WebView actual player session ${JSON.stringify({
      font,
      playerUrl,
      workletUrl,
      decodeWorkerUrl,
      tick: proof.tick,
      boardKey: proof.boardKey,
      audioOpen: proof.audioOpen,
      peak: proof.peak,
      worklet: actualWorklet,
      bankLoads: proof.bankLoads,
      bankProvenance: proof.bankProvenance,
      workletRuntimeProvenance: "instrumented",
      workletProbeError: proof.workletProbeError,
      wasmUses,
      workerControlUses,
      workletUses,
      violations,
      workletControlUses,
      warnings: proof.warnings,
      nativeMobile: "unverified",
    })}`);
  }
}

export async function run(): Promise<void> {
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (folder === undefined) fail("the test workspace has no folder");
  log(`workspace ${folder.uri.toString()}`);

  const program = vscode.Uri.joinPath(folder.uri, "Prg", "probe.prg");
  const board = vscode.Uri.joinPath(folder.uri, "Boards", "probe.brd");
  const text = new TextDecoder().decode(await vscode.workspace.fs.readFile(program));
  const callLine = text.split("\n").findIndex((line) => !line.trimStart().startsWith("//") && line.includes("result = twice(seed)")) + 1;
  equal(callLine > 0, true, "the fixture has the call line");
  const calleeLine = text.split("\n").findIndex((line) => !line.trimStart().startsWith("//") && line.includes("local(doubled)")) + 1;

  const extension = vscode.extensions.getExtension(EXTENSION_ID);
  if (extension === undefined) fail(`the extension ${EXTENSION_ID} is installed (installed: ${vscode.extensions.all.map((entry) => entry.id).join(", ")})`);
  log(`manifest main=${String(extension.packageJSON.main)} browser=${String(extension.packageJSON.browser)}`);

  // A dialect preview is a new unsaved document, never an in-place project edit.
  await extension.activate();
  await runningProjectScenario(folder);
  await programEditingScenario(folder);
  const previewText = 'Mwin("Hello there")\n';
  await vscode.commands.executeCommand("rpgcode.previewTk2Conversion", previewText);
  const preview = vscode.window.activeTextEditor?.document;
  if (preview === undefined) fail("the conversion preview opened an editor");
  equal(preview.isUntitled, true, "conversion preview is unsaved");
  equal(preview.languageId, "rpgcode", "preview uses the 3.1 language mode");
  equal(preview.getText(), previewText, "preview contains the converted text");
  equal(new TextDecoder().decode(await vscode.workspace.fs.readFile(program)), text, "preview leaves the original file untouched");
  // Debug's save-before-start must not wait on the deliberately unsaved preview.
  await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");

  // Exercise the real web client and language-server worker, not a transport mock.
  const callText = "threadSleep(1, ";
  const callDocument = await vscode.workspace.openTextDocument({ language: "rpgcode", content: callText });
  const diagnosticsReady = Promise.withResolvers<void>();
  const diagnosticsListener = vscode.languages.onDidChangeDiagnostics((event) => {
    if (event.uris.some((uri) => uri.toString() === callDocument.uri.toString()) &&
        vscode.languages.getDiagnostics(callDocument.uri).length > 0) {
      diagnosticsListener.dispose();
      diagnosticsReady.resolve();
    }
  });
  if (vscode.languages.getDiagnostics(callDocument.uri).length > 0) {
    diagnosticsListener.dispose();
    diagnosticsReady.resolve();
  }
  await vscode.window.showTextDocument(callDocument);
  await withTimeout(diagnosticsReady.promise, "signature-help document diagnostics");
  const tip = await withTimeout(
    vscode.commands.executeCommand<vscode.SignatureHelp>("vscode.executeSignatureHelpProvider", callDocument.uri, new vscode.Position(0, callText.length)),
    "web language-server signature help",
  );
  if (tip === undefined) fail("the web language server returns signature help");
  equal(tip.activeParameter, 1, "signature help selects the second argument");
  equal(tip.signatures[0]?.label.startsWith("threadsleep("), true, "signature help uses the registered command");
  await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");

  const stops = stopQueue();
  const started = new Promise<vscode.DebugSession>((resolve) => {
    const listener = vscode.debug.onDidStartDebugSession((session) => {
      if (session.type === "rpgcode") {
        listener.dispose();
        resolve(session);
      }
    });
  });
  const terminated = new Promise<void>((resolve) => {
    const listener = vscode.debug.onDidTerminateDebugSession((session) => {
      if (session.type === "rpgcode") {
        listener.dispose();
        resolve();
      }
    });
  });

  vscode.debug.addBreakpoints([
    new vscode.SourceBreakpoint(new vscode.Location(program, new vscode.Position(callLine - 1, 0))),
  ]);
  log(`breakpoint at ${program.path}:${callLine}`);

  try {
    equal(await withTimeout(
      vscode.debug.startDebugging(folder, {
        type: "rpgcode",
        request: "launch",
        name: "RPGCode web probe",
        program: program.toString(),
        board: board.toString(),
        seed: 7,
      }),
      "startDebugging",
    ), true, "startDebugging returned true");
    const session = await withTimeout(started, "the rpgcode session");

    const entry = await withTimeout(stops.next(), "the entry stop");
    equal(entry.reason, "entry", "the session stops at entry once the client is configured");
    log(`entry stop on thread ${entry.threadId}`);

    // Continue to the breakpoint the *client* installed.
    await session.customRequest("continue", { threadId: 1 });
    const hit = await withTimeout(stops.next(), "the breakpoint stop");
    equal(hit.reason, "breakpoint", "the breakpoint the client set is hit");
    equal(hit.threadId, 1, "the blocking thread stopped");
    equal(hit.line, callLine, "the stop is on the call line");

    const threads = recordOf(await session.customRequest("threads"));
    equal(JSON.stringify((threads.threads as Body[]).map((thread) => thread.id)), JSON.stringify([1, 2]), "two threads with their frames");
    const stopped = await stackFrames(session, 1);
    equal(stopped[0]?.name, "compute", "the stop is inside compute()");
    equal(stopped[0]?.line, callLine, "the top frame reports the call line");
    equal(stopped.length, 2, "the top-level frame and compute()");
    equal((await stackFrames(session, 2)).length, 1, "the started thread has a frame of its own");

    // A local of the innermost frame and the globals.
    deepEqualish(await variablesOf(session, stopped[0]?.id, 0), { seed: "3" }, "compute()'s local");
    const globals = await variablesOf(session, stopped[0]?.id, 1);
    equal(globals.total, "1", "the global table");
    equal(globals.spare, "2", "the started thread's id is a global");

    // Step into the call: a third frame, on the callee's first line.
    await session.customRequest("stepIn", { threadId: 1 });
    const steppedIn = await withTimeout(stops.next(), "the stepIn stop");
    equal(steppedIn.reason, "step", "stepping reports a step stop");
    const inside = await stackFrames(session, 1);
    equal(inside.length, 3, "stepping in pushed a frame");
    equal(inside[0]?.name, "twice", "the new frame is the callee");
    equal(inside[0]?.line, calleeLine, "the callee's first line");
    // A local of the frame below the innermost, which is the frame we came from.
    deepEqualish(await variablesOf(session, inside[1]?.id, 0), { seed: "3" }, "compute()'s local, read from below the innermost frame");
    const watch = recordOf(await session.customRequest("evaluate", { expression: "seed + 1", frameId: inside[1]?.id }));
    equal(watch.result, "4", "a watch expression evaluates in the caller's frame");

    // Step out: back to the caller, the frame popped.
    await session.customRequest("stepOut", { threadId: 1 });
    const steppedOut = await withTimeout(stops.next(), "the stepOut stop");
    equal(steppedOut.reason, "step");
    const back = await stackFrames(session, 1);
    equal(back.length, 2, "stepping out popped the frame");
    equal(back[0]?.name, "compute");

    // Step over the call: the frame count is unchanged and the line moves on.
    await session.customRequest("next", { threadId: 1 });
    const steppedOver = await withTimeout(stops.next(), "the next stop");
    equal(steppedOver.reason, "step");
    const over = await stackFrames(session, 1);
    equal(over.length, 2, "stepping over does not push a frame");
    equal(over[0]?.line, callLine + 1, "stepping over lands on the following statement");

    // A watch that must be refused, with the adapter's own code in the message.
    let refusal: string | undefined;
    try {
      await session.customRequest("evaluate", { expression: "counter = 1", frameId: over[0]?.id });
    } catch (error) {
      refusal = error instanceof Error ? error.message : String(error);
    }
    if (refusal === undefined || !refusal.includes("evaluate.assignment")) fail(`an assignment is refused with evaluate.assignment, got ${String(refusal)}`);

    // Run to the end.
    await session.customRequest("continue", { threadId: 1 });
    await withTimeout(terminated, "the session to terminate", 60_000);
    log("the debugger scenario passed in VS Code for the Web");
  } finally {
    stops.dispose();
    vscode.debug.removeBreakpoints(vscode.debug.breakpoints);
  }
  await vscodePlayerWebviewAudioScenario();
}

function deepEqualish(actual: Record<string, string>, expected: Record<string, string>, message: string): void {
  for (const [key, value] of Object.entries(expected)) equal(actual[key], value, `${message} (${key})`);
}
