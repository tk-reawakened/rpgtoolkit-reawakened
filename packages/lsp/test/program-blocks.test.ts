import { deepEqual, equal } from "node:assert/strict";
import test from "node:test";
import type { DidOpenTextDocumentParams, DocumentSymbol, DocumentSymbolParams, FoldingRange } from "vscode-languageserver-protocol";
import { createServer, type ServerConnection } from "../src/index.ts";

/** #5221: folding ranges and whole-function symbol extents (docs/spec/engine/rpgcode-tooling.md#tool-15). */

function client() {
  let open: (params: DidOpenTextDocumentParams) => void = () => {};
  let symbols: (params: DocumentSymbolParams) => DocumentSymbol[] = () => [];
  let initialize: () => { capabilities: Record<string, unknown> } = () => ({ capabilities: {} });
  const requests = new Map<string, (params: unknown) => unknown>();
  const absent = { dispose: () => {} };
  const connection = {
    onInitialize: (handler: typeof initialize) => { initialize = handler; return absent; },
    onDidOpenTextDocument: (handler: typeof open) => { open = handler; return absent; },
    onDidChangeTextDocument: () => absent,
    onDidCloseTextDocument: () => absent,
    onHover: () => absent,
    onCompletion: () => absent,
    onDefinition: () => absent,
    onDocumentSymbol: (handler: typeof symbols) => { symbols = handler; return absent; },
    onSignatureHelp: () => absent,
    onDocumentFormatting: () => absent,
    showMessage: () => {},
    onRequest: (method: string, handler: (params: unknown) => unknown) => { requests.set(method, handler); return absent; },
    onCodeAction: () => absent,
    onNotification: () => absent,
    sendDiagnostics: () => {},
  } as unknown as ServerConnection;
  createServer(connection);
  const uri = "file:///blocks.prg";
  return {
    get capabilities() { return initialize().capabilities; },
    open: (text: string) => open({ textDocument: { uri, languageId: "rpgcode", version: 1, text } }),
    folds: (target = uri) => requests.get("textDocument/foldingRange")!({ textDocument: { uri: target } }) as FoldingRange[],
    symbols: () => symbols({ textDocument: { uri } }),
  };
}

const PROGRAM = "function outer(a)\n{\n  if (a) {\n    mwin(\"{\")\n  }\n}\n:spot\nfunction lone() { }\n";

test("the server folds a program's blocks, even when it does not compile", () => {
  const server = client();
  equal(server.capabilities.foldingRangeProvider, true);
  server.open(PROGRAM);
  deepEqual(server.folds(), [{ startLine: 0, endLine: 4 }, { startLine: 2, endLine: 3 }]);
  server.open("function broken( {\n  x = \n}\n");
  deepEqual(server.folds(), [{ startLine: 0, endLine: 1 }]);
  deepEqual(server.folds("file:///unknown.prg"), []);
});

test("a function's symbol spans its block; its name stays the selection", () => {
  const server = client();
  server.open(PROGRAM);
  const [outer, spot, lone] = server.symbols();
  deepEqual([outer!.name, outer!.range, outer!.selectionRange.start.line], ["outer", { start: { line: 0, character: 0 }, end: { line: 5, character: 1 } }, 0]);
  deepEqual(spot!.range, spot!.selectionRange, "a label keeps its name");
  deepEqual(lone!.range, lone!.selectionRange, "a block on one line is not a block");
});
