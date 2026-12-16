import { deepEqual, equal } from "node:assert/strict";
import test from "node:test";
import type { DidOpenTextDocumentParams, Location, SymbolInformation } from "vscode-languageserver-protocol";
import { createServer, PROGRAM_TEXT_REQUEST, PROJECT_NOTIFICATION, type ServerConnection } from "../src/index.ts";
import type { ProgramTextResult } from "../src/protocol.ts";
import { mainFileBytes, memoryProject, type MemoryProject } from "./project-support.ts";

/**
 * #5219: references, project symbols and program text across the running project
 * (docs/spec/engine/rpgcode-tooling.md#tool-14).
 */

type Client = {
  project(project: MemoryProject): void;
  open(uri: string, text: string): void;
  references(uri: string, line: number, character: number, includeDeclaration?: boolean): Location[];
  symbols(query: string): SymbolInformation[];
  text(uri: string): ProgramTextResult;
  capabilities: Record<string, unknown>;
};

function client(): Client {
  let open: (params: DidOpenTextDocumentParams) => void = () => {};
  let initialize: () => { capabilities: Record<string, unknown> } = () => ({ capabilities: {} });
  const notifications = new Map<string, (params: unknown) => void>();
  const requests = new Map<string, (params: unknown) => unknown>();
  const absent = { dispose: () => {} };
  const connection = {
    onInitialize: (handler: () => { capabilities: Record<string, unknown> }) => { initialize = handler; return absent; },
    onDidOpenTextDocument: (handler: (params: DidOpenTextDocumentParams) => void) => { open = handler; return absent; },
    onDidChangeTextDocument: () => absent,
    onDidCloseTextDocument: () => absent,
    onHover: () => absent,
    onCompletion: () => absent,
    onDefinition: () => absent,
    onDocumentSymbol: () => absent,
    onSignatureHelp: () => absent,
    onDocumentFormatting: () => absent,
    showMessage: () => {},
    onRequest: (method: string, handler: (params: unknown) => unknown) => { requests.set(method, handler); return absent; },
    onCodeAction: () => absent,
    onNotification: (method: string, handler: (params: unknown) => void) => { notifications.set(method, handler); return absent; },
    sendDiagnostics: () => {},
  } as unknown as ServerConnection;
  createServer(connection);
  return {
    project: (project) => notifications.get(PROJECT_NOTIFICATION)?.(project.snapshot(1)),
    open: (uri, text) => open({ textDocument: { uri, languageId: "rpgcode", version: 1, text } }),
    references: (uri, line, character, includeDeclaration = false) =>
      requests.get("textDocument/references")!({ textDocument: { uri }, position: { line, character }, context: { includeDeclaration } }) as Location[],
    symbols: (query) => requests.get("workspace/symbol")!({ query }) as SymbolInformation[],
    text: (uri) => requests.get(PROGRAM_TEXT_REQUEST)!({ uri }) as ProgramTextResult,
    get capabilities() { return initialize().capabilities; },
  };
}

const LIB = "\nfunction helper(a) {\n  return a\n}\n:spot\n";
const MAIN = '#include "lib.prg"\ny = helper(1)\nz = helper(2)\nhelperish()\n';
const OTHER = 'mwin("a")\nq = lib.helper(3)\n';

function game(): MemoryProject {
  return memoryProject({ "Main/game.gam": mainFileBytes("tk3"), "Prg/lib.prg": LIB, "Prg/main.prg": MAIN, "Prg/Other.prg": OTHER }, "Main/game.gam");
}

const at = (found: readonly Location[], project: MemoryProject): string[] =>
  found.map((item) => `${item.uri === project.uri("Prg/lib.prg") ? "lib" : item.uri === project.uri("Prg/main.prg") ? "main" : "other"}:${item.range.start.line}:${item.range.start.character}`);

test("the server says it answers references and project symbols", () => {
  const capabilities = client().capabilities;
  equal(capabilities.referencesProvider, true);
  equal(capabilities.workspaceSymbolProvider, true);
});

test("references from a call find every call of that function in every program, open or not", () => {
  const project = game();
  const server = client();
  server.project(project);
  server.open(project.uri("Prg/main.prg"), MAIN);
  deepEqual(at(server.references(project.uri("Prg/main.prg"), 1, 5), project), ["main:1:4", "main:2:4", "other:1:4"]);
  deepEqual(at(server.references(project.uri("Prg/main.prg"), 1, 5, true), project), ["lib:1:0", "main:1:4", "main:2:4", "other:1:4"], "the declaration comes first");
  deepEqual(server.references(project.uri("Prg/main.prg"), 3, 2), [], "an unknown name has no references");
});

test("references from the declaration's name find the same calls", () => {
  const project = game();
  const server = client();
  server.project(project);
  server.open(project.uri("Prg/lib.prg"), LIB);
  deepEqual(at(server.references(project.uri("Prg/lib.prg"), 1, 11), project), ["main:1:4", "main:2:4", "other:1:4"]);
  deepEqual(server.references(project.uri("Prg/lib.prg"), 2, 3), [], "the function's body is not its name");
});

test("project symbols list each program's own functions and labels, filtered by a folded substring", () => {
  const project = game();
  const server = client();
  server.project(project);
  deepEqual(server.symbols("HELP").map((item) => [item.name, item.kind, item.containerName, item.location.range.start.line]), [["helper", 12, "Prg/lib.prg", 1]]);
  deepEqual(server.symbols("").map((item) => item.name), ["helper", "spot"], "an included function is listed once, by the program that declares it");
});

test("program text answers the open buffer, else the snapshot, and nothing outside the project", () => {
  const project = game();
  const server = client();
  server.project(project);
  deepEqual(server.text(project.uri("Prg/Other.prg")), { text: OTHER });
  server.open(project.uri("Prg/Other.prg"), "typed\n");
  deepEqual(server.text(project.uri("Prg/Other.prg")), { text: "typed\n" });
  equal(server.text("file:///elsewhere/x.prg"), null);
});
