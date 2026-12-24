import { deepEqual, equal, ok, rejects } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { mainCodec } from "@tk-reawakened/editor-model";
import type { DialogQuestion, DialogService } from "@tk-reawakened/platform-services";
import { openBetaOriginal } from "../src/index.ts";

type FileNode = { bytes: Uint8Array };
type Node = Directory | FileNode;
class Directory {
  readonly kind = "directory";
  readonly name: string;
  readonly children = new Map<string, Node>();
  private readonly events: string[];
  permission: PermissionState = "granted";
  constructor(name: string, events: string[]) { this.name = name; this.events = events; }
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
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    document: {}, showDirectoryPicker: async (options: { mode: string }) => { events.push(`picker:${options.mode}`); return root; },
  } });
  return () => { if (previous) Object.defineProperty(globalThis, "window", previous); else Reflect.deleteProperty(globalThis, "window"); };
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
