import { deepEqual, equal, match, notEqual, ok, rejects } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { mainCodec } from "@tk-reawakened/editor-model";
import type { DialogQuestion, DialogService, LanguageService } from "@tk-reawakened/platform-services";
import { openBetaOriginal } from "../src/index.ts";

type FileNode = { bytes: Uint8Array; writes?: number };
type Node = Directory | FileNode;
const savedFolders: { id: string; root: Directory }[] = [];
class Directory {
  readonly kind = "directory";
  readonly name: string;
  readonly children = new Map<string, Node>();
  private readonly events: string[];
  permission: PermissionState = "granted";
  constructor(name: string, events: string[]) { this.name = name; this.events = events; }
  async isSameEntry(other: FileSystemHandle): Promise<boolean> { return other === this; }
  async getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<Directory> {
    let node = this.children.get(name);
    if (node === undefined && options?.create) { node = new Directory(name, this.events); this.children.set(name, node); }
    if (node instanceof Directory) return node;
    throw new DOMException("Not found or not a directory", "NotFoundError");
  }
  async getFileHandle(name: string, options?: { create?: boolean }): Promise<FileSystemFileHandle> {
    let node = this.children.get(name);
    if (node === undefined && options?.create) { node = { bytes: new Uint8Array() }; this.children.set(name, node); }
    if (node === undefined || node instanceof Directory) throw new DOMException("Not found or not a file", "NotFoundError");
    const file = node;
    return {
      getFile: async () => ({ size: file.bytes.length, lastModified: 1,
        stream: () => new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(file.bytes.slice()); controller.close(); } }),
        arrayBuffer: async () => file.bytes.slice().buffer,
        slice: (start = 0, end = file.bytes.length) => ({ arrayBuffer: async () => file.bytes.slice(start, end).buffer }) as Blob,
      } as File),
      createWritable: async () => {
        file.writes = (file.writes ?? 0) + 1;
        let staged = new Uint8Array();
        return { write: async (data: ArrayBuffer | Uint8Array) => { staged = data instanceof Uint8Array ? data.slice() : new Uint8Array(data.slice(0)); },
          close: async () => { file.bytes = staged; }, abort: async () => undefined } as FileSystemWritableFileStream;
      },
    } as FileSystemFileHandle;
  }
  async *entries(): AsyncIterableIterator<[string, FileSystemHandle]> {
    for (const [name, node] of this.children) yield [name, { kind: node instanceof Directory ? "directory" : "file" } as FileSystemHandle];
  }
  async requestPermission(): Promise<PermissionState> { this.events.push("permission"); return this.permission; }
}

const main9 = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/versions/main/main_minor9.gam", import.meta.url)));
const main8 = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/versions/main/main_minor8.gam", import.meta.url)));
function folder(main = main9): { root: Directory; events: string[] } {
  const events: string[] = [];
  const root = new Directory("Current Starter", events);
  const mainFolder = new Directory("Main", events);
  mainFolder.children.set("game.gam", { bytes: main });
  root.children.set("Main", mainFolder);
  return { root, events };
}
function usePicker(root: Directory, events: string[]): () => void {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  const previousIndexedDb = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const database = {
    objectStoreNames: { contains: () => true },
    createObjectStore: () => undefined,
    close: () => undefined,
    transaction: (_store: string, mode?: string) => {
      const transaction = {
        objectStore: () => ({
        getAll: () => {
          const request: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
          queueMicrotask(() => { request.result = savedFolders.slice(); request.onsuccess?.(); });
          return request;
        },
        add: (record: { id: string; root: Directory }) => {
          const request: { onsuccess?: () => void; onerror?: () => void } = {};
          queueMicrotask(() => { savedFolders.push(record); request.onsuccess?.(); transaction.oncomplete?.(); });
          return request;
        },
      }),
      oncomplete: undefined as (() => void) | undefined,
      onabort: undefined as (() => void) | undefined,
      error: null,
      mode,
      };
      return transaction;
    },
  };
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: {
    open: () => {
      const request: { result?: unknown; onupgradeneeded?: () => void; onsuccess?: () => void } = { result: database };
      queueMicrotask(() => request.onsuccess?.());
      return request;
    },
  } });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { locks: { request: async (_name: string, callback: () => Promise<unknown>) => callback() } } });
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    document: {}, showDirectoryPicker: async (options: { mode: string }) => { events.push(`picker:${options.mode}`); return root; },
  } });
  return () => {
    if (previous) Object.defineProperty(globalThis, "window", previous); else Reflect.deleteProperty(globalThis, "window");
    if (previousIndexedDb) Object.defineProperty(globalThis, "indexedDB", previousIndexedDb); else Reflect.deleteProperty(globalThis, "indexedDB");
    if (previousNavigator) Object.defineProperty(globalThis, "navigator", previousNavigator); else Reflect.deleteProperty(globalThis, "navigator");
  };
}

function dialogs(answer: "edit" | "cancel", events: string[]): DialogService {
  return {
    async ask<Id extends string>(question: DialogQuestion<Id>) {
      events.push("confirm");
      equal(question.message, "Edit the original folder “Current Starter” in beta?");
      ok(question.detail.includes("changes the original files"));
      deepEqual(question.choices.map(({ id, label }) => [id, label]), [["cancel", "Cancel"], ["edit", "Edit Original Folder"]]);
      return answer as Id;
    },
    async pickSavePath() { return null; },
  };
}

test("verified original folder allows a title edit without changing its main-file version", async () => {
  const { root, events } = folder();
  const restore = usePicker(root, events);
  try {
    const project = await openBetaOriginal({ dialogs: dialogs("edit", events) });
    ok(project);
    deepEqual(events, ["picker:read", "confirm", "permission"]);
    const opened = await project.workspace.open("Main/game.gam");
    ok(opened.ok && opened.document.kind === "main");
    const before = (root.children.get("Main") as Directory).children.get("game.gam") as FileNode;
    const changed = opened.document.apply({ type: "set-game-title", title: "Beta title" });
    ok(changed.ok);
    const saved = await opened.document.save();
    ok(saved.ok);
    const result = mainCodec.read(before.bytes, "Main/game.gam");
    ok(result.ok);
    equal(result.value.gameTitle, "Beta title");
    equal(mainCodec.formatVersionInBytes?.(before.bytes), "2.9");
  } finally { restore(); }
});

test("reopening the same original keeps its beta preview namespace but repeats verification and consent", async () => {
  const { root, events } = folder();
  const restore = usePicker(root, events);
  try {
    const first = await openBetaOriginal({ dialogs: dialogs("edit", events) });
    ok(first);
    first.deactivate();
    const reopened = await openBetaOriginal({ dialogs: dialogs("edit", events) });
    ok(reopened);
    equal(reopened.project.id, first.project.id);
    deepEqual(events, ["picker:read", "confirm", "permission", "picker:read", "confirm", "permission"]);
    reopened.deactivate();
  } finally { restore(); }
});

test("unrelated folders with the same display name get separate beta preview namespaces", async () => {
  const firstFolder = folder();
  const secondFolder = folder();
  const events = [...firstFolder.events, ...secondFolder.events];
  let firstId: string;
  const restoreFirst = usePicker(firstFolder.root, firstFolder.events);
  try {
    const first = await openBetaOriginal({ dialogs: dialogs("edit", firstFolder.events) });
    ok(first);
    firstId = first.project.id;
    first.deactivate();
  } finally { restoreFirst(); }
  const restoreSecond = usePicker(secondFolder.root, secondFolder.events);
  try {
    const second = await openBetaOriginal({ dialogs: dialogs("edit", secondFolder.events) });
    ok(second);
    notEqual(second.project.id, firstId);
    second.deactivate();
  } finally { restoreSecond(); }
});

test("canceling confirmation does not request write permission", async () => {
  const { root, events } = folder();
  const restore = usePicker(root, events);
  try {
    equal(await openBetaOriginal({ dialogs: dialogs("cancel", events) }), null);
    deepEqual(events, ["picker:read", "confirm"]);
  } finally { restore(); }
});

test("unknown folder formats fail closed before consent", async () => {
  const { root, events } = folder();
  root.children.set("readme.unknown", { bytes: new Uint8Array([1]) });
  const restore = usePicker(root, events);
  try {
    await rejects(openBetaOriginal({ dialogs: dialogs("edit", events) }), /readme\.unknown.*cannot verify.*Project ZIP/);
    deepEqual(events, ["picker:read"]);
  } finally { restore(); }
});

test("write permission denial leaves the original unopened and explains the ZIP path", async () => {
  const { root, events } = folder();
  root.permission = "denied";
  const restore = usePicker(root, events);
  try {
    await rejects(openBetaOriginal({ dialogs: dialogs("edit", events) }), /Write access.*not granted.*Project ZIP/);
    deepEqual(events, ["picker:read", "confirm", "permission"]);
  } finally { restore(); }
});

test("new document writes are refused by original-folder access", async () => {
  const { root, events } = folder();
  const restore = usePicker(root, events);
  try {
    const project = await openBetaOriginal({ dialogs: dialogs("edit", events) });
    ok(project);
    const result = await project.services.fs.write("Main/new-game.gam", main9);
    ok(!result.ok);
    ok(!((root.children.get("Main") as Directory).children.has("new-game.gam")));
  } finally { restore(); }
});

test("writing 2.9 bytes over a verified 2.8 destination is refused before opening a writer", async () => {
  const { root, events } = folder(main8);
  const restore = usePicker(root, events);
  try {
    const project = await openBetaOriginal({ dialogs: dialogs("edit", events) });
    ok(project);
    const file = (root.children.get("Main") as Directory).children.get("game.gam") as FileNode;
    const result = await project.services.fs.writeProject(project.project.id, "Main/game.gam", main9);
    ok(!result.ok);
    equal(file.writes ?? 0, 0);
    deepEqual(file.bytes, main8);
    project.deactivate();
  } finally { restore(); }
});

test("writing unchanged 2.8 bytes to a verified 2.8 destination remains permitted", async () => {
  const { root, events } = folder(main8);
  const restore = usePicker(root, events);
  try {
    const project = await openBetaOriginal({ dialogs: dialogs("edit", events) });
    ok(project);
    const file = (root.children.get("Main") as Directory).children.get("game.gam") as FileNode;
    const result = await project.services.fs.writeProject(project.project.id, "Main/game.gam", main8.slice());
    ok(result.ok);
    equal(file.writes, 1);
    deepEqual(file.bytes, main8);
    project.deactivate();
  } finally { restore(); }
});

// A language service puts the change-notifying wrapper into the write path, as the browser editor's worker does.
for (const [label, language] of [["", undefined], [", through the language service's wrapper", {} as LanguageService]] as const) {
  test(`a same-format replacement after the editor's own check is refused and both versions are kept${label} (#5404)`, async () => {
    const { root, events } = folder();
    const restore = usePicker(root, events);
    try {
      const project = await openBetaOriginal({ dialogs: dialogs("edit", events), ...(language === undefined ? {} : { language }) });
      ok(project);
      const opened = await project.workspace.open("Main/game.gam");
      ok(opened.ok && opened.document.kind === "main");
      const file = (root.children.get("Main") as Directory).children.get("game.gam") as FileNode;
      const other = mainCodec.read(main9, "Main/game.gam");
      ok(other.ok);
      const external = mainCodec.write({ ...other.value, gameTitle: "Another editor" });
      ok(external.ok);
      equal(mainCodec.formatVersionInBytes?.(external.value), "2.9");
      const fs = project.services.fs;
      const writeProject = fs.writeProject;
      // The document model has compared and kept the saved revision by the time it asks for the write.
      fs.writeProject = (...args) => { file.bytes = external.value.slice(); return writeProject(...args); };
      ok(opened.document.apply({ type: "set-game-title", title: "Unsaved edit" }).ok);
      const saved = await opened.document.save();
      ok(!saved.ok);
      match(saved.failure.message, /changed while this edit was being saved/);
      deepEqual(file.bytes, external.value);
      equal(file.writes, undefined, "no writer was opened");
      ok(opened.document.getSnapshot().dirty, "the edit is still unsaved");
      fs.writeProject = writeProject;
      const again = await opened.document.save();
      ok(!again.ok);
      equal(again.failure.kind, "conflict", "the next save asks which version to keep");
      deepEqual(file.bytes, external.value);
    } finally { restore(); }
  });
}

test("saving refuses an externally upgraded destination and preserves its bytes", async () => {
  const { root, events } = folder(main8);
  const restore = usePicker(root, events);
  try {
    const project = await openBetaOriginal({ dialogs: dialogs("edit", events) });
    ok(project);
    const opened = await project.workspace.open("Main/game.gam");
    ok(opened.ok && opened.document.kind === "main");
    const file = (root.children.get("Main") as Directory).children.get("game.gam") as FileNode;
    file.bytes = main9.slice();
    const changed = opened.document.apply({ type: "set-game-title", title: "Do not overwrite newer format" });
    ok(changed.ok);
    const saved = await opened.document.save();
    ok(!saved.ok);
    ok(opened.document.getSnapshot().dirty);
    const direct = await project.services.fs.writeProject(project.project.id, "Main/game.gam", main8);
    ok(!direct.ok);
    deepEqual(file.bytes, main9);
  } finally { restore(); }
});
