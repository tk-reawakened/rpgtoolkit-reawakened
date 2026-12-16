import { deepEqual, equal, ok } from "node:assert/strict";
import test from "node:test";
import type { DidChangeTextDocumentParams, DidOpenTextDocumentParams } from "vscode-languageserver-protocol";
import { bookmarkTask, createServer, PROJECT_NOTIFICATION, PROJECT_PROBLEMS_REQUEST, UNASSESSED_CODE, type ServerConnection } from "../src/index.ts";
import type { ProjectProblemsResult } from "../src/protocol.ts";
import { mainFileBytes, memoryProject, type MemoryProject } from "./project-support.ts";

/**
 * #5216: one request answers every program's problems and comment bookmarks, open or not
 * (docs/spec/engine/rpgcode-tooling.md#tool-13-request).
 */

type Client = {
  project(project: MemoryProject, revision?: number): void;
  open(uri: string, text: string): void;
  change(uri: string, text: string): void;
  problems(): ProjectProblemsResult;
};

function client(): Client {
  let open: (params: DidOpenTextDocumentParams) => void = () => {};
  let change: (params: DidChangeTextDocumentParams) => void = () => {};
  const notifications = new Map<string, (params: unknown) => void>();
  const requests = new Map<string, (params: unknown) => unknown>();
  const absent = { dispose: () => {} };
  const connection: ServerConnection = {
    onInitialize: () => absent,
    onDidOpenTextDocument: (handler) => { open = handler; return absent; },
    onDidChangeTextDocument: (handler) => { change = handler; return absent; },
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
    onNotification: (method, handler) => { notifications.set(method, handler); return absent; },
    sendDiagnostics: () => {},
  } as ServerConnection;
  createServer(connection);
  return {
    project: (project, revision = 1) => notifications.get(PROJECT_NOTIFICATION)?.(project.snapshot(revision)),
    open: (uri, text) => open({ textDocument: { uri, languageId: "rpgcode", version: 1, text } }),
    change: (uri, text) => change({ textDocument: { uri, version: 2 }, contentChanges: [{ text }] }),
    problems: () => requests.get(PROJECT_PROBLEMS_REQUEST)!(undefined) as ProjectProblemsResult,
  };
}

function game(files: Readonly<Record<string, string>>): MemoryProject {
  return memoryProject({ "Main/game.gam": mainFileBytes("tk3"), ...files }, "Main/game.gam");
}

test("with no running project the request says why and lists nothing", () => {
  const answer = client().problems();
  deepEqual(answer.files, []);
  ok(answer.unavailable !== undefined && answer.unavailable.length > 0);
});

test("every program is listed in folded path order, with problems in files that are not open", () => {
  const project = game({
    "Prg/zeta.prg": 'mwin("fine")\n',
    "Prg/Alpha.prg": "nope()\n",
    "Prg/broken.prg": 'if (\nmwin("x")\n',
  });
  const server = client();
  server.project(project, 3);
  const answer = server.problems();
  equal(answer.revision, 3);
  equal(answer.unavailable, undefined);
  deepEqual(answer.files.map((file) => file.path), ["Prg/Alpha.prg", "Prg/broken.prg", "Prg/zeta.prg"]);
  const byPath = new Map(answer.files.map((file) => [file.path, file]));
  deepEqual(byPath.get("Prg/Alpha.prg")!.diagnostics.map((item) => item.code), ["lint/unknown-command"]);
  equal(byPath.get("Prg/Alpha.prg")!.uri, project.uri("Prg/Alpha.prg"));
  ok(byPath.get("Prg/broken.prg")!.diagnostics.some((item) => item.severity === 1), "a syntax error is reported for a closed file");
  deepEqual(byPath.get("Prg/zeta.prg")!.diagnostics, []);
  ok(answer.files.every((file) => file.diagnostics.every((item) => item.code !== UNASSESSED_CODE)));
});

test("an open buffer is read as typed, unsaved typing included", () => {
  const project = game({ "Prg/main.prg": 'mwin("fine")\n' });
  const server = client();
  server.project(project);
  const uri = project.uri("Prg/main.prg");
  server.open(uri, 'mwin("fine")\n');
  deepEqual(server.problems().files[0]!.diagnostics, []);
  server.change(uri, 'mwin("fine")\nnope()\n');
  deepEqual(server.problems().files[0]!.diagnostics.map((item) => item.code), ["lint/unknown-command"]);
});

test("comment bookmarks are listed with zero-based positions and task tags", () => {
  const project = game({ "Prg/notes.prg": '// Setup\nmwin("a")\n  // TODO: add the shop\n* fixme later\nmwin("b") // trailing is not a bookmark\n' });
  const server = client();
  server.project(project);
  const bookmarks = server.problems().files[0]!.bookmarks;
  deepEqual(bookmarks.map((item) => [item.line, item.character, item.task ?? null]), [[0, 0, null], [2, 2, "TODO"], [3, 0, "FIXME"]]);
  ok(bookmarks[1]!.name.includes("add the shop"));
});

test("a task tag is a whole word at the start of the name, in any case", () => {
  deepEqual(["TODO", "todo: x", "Fixme now", "HACK:", "xxx", "TODOS", "a TODO", "hackathon"].map(bookmarkTask), ["TODO", "TODO", "FIXME", "HACK", "XXX", undefined, undefined, undefined]);
});
